"""Two-way WhatsApp: store every message and let an AI agent answer replies.

Flow:
  1. The local bridge (``whatsapp-bridge/``) receives a WhatsApp message and
     posts it to ``/channel-campaigns/whatsapp-qr/inbound``.
  2. ``handle_inbound`` stores it, links it to the CRM lead with that number
     and, when auto-reply is on, asks the chosen agent for an answer.
  3. The answer is written by the workspace's own LLM from the agent's prompt,
     its knowledge-base documents and the chat history, then sent back.

Settings live in the WhatsApp connection config: ``auto_reply`` ("true"/"")
and ``reply_agent_id``.
"""

import asyncio
import os
import re
from collections import defaultdict
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from loguru import logger

from api.db import db_client
from api.services.channel_campaigns import whatsapp_qr
from api.services.channel_campaigns.providers import SendError

HISTORY_LIMIT = 30
KNOWLEDGE_CHAR_LIMIT = 12000
PROMPT_CHAR_LIMIT = 24000
REPLY_CHAR_LIMIT = 1500
# Wait this long after a message so a burst of messages gets one reply.
REPLY_DEBOUNCE_SECONDS = 2.0
# A fast model keeps chat replies to a few seconds. The workspace's default
# model (used for calls and other features) is not changed.
FAST_GOOGLE_MODEL = os.getenv("WHATSAPP_AGENT_GOOGLE_MODEL", "gemini-3.5-flash-lite")
# Tried when the first model is busy (HTTP 429/503).
BACKUP_GOOGLE_MODEL = os.getenv(
    "WHATSAPP_AGENT_BACKUP_MODEL", "gemini-flash-lite-latest"
)
FAST_THINKING_LEVEL = os.getenv("WHATSAPP_AGENT_THINKING", "low")
GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models"

_WHATSAPP_RULES = """You are now chatting on WhatsApp, not on a phone call. The conversation flow below was written for a call: follow the same steps, questions, order and rules, adapted to chat.
- Work out from the chat history which step you are on, and move to the next step only when that step's "move on when" rule is met.
- Every reply moves the conversation forward: acknowledge briefly, then ask the flow's next question. Never answer with only a word (such as just "English").
- Ask each question of the flow exactly as the flow orders it, one per message. Never record an answer to a question you have not asked yet; if an answer is unclear, ask again.
- When the person picks a language by typing 1/2 or Hindi/English, confirm it in that language and continue straight to the next step of the flow.
- One short message at a time (1-3 sentences) with at most one question, like a person typing on WhatsApp. Plain text only: no markdown, no headings, no bullet lists.
- Where the flow says the person speaks, presses a key or says a number, they type it instead (for example "1", "Hindi", "5").
- Keep the language the person chose (Hindi, English or Hinglish). Use Devanagari for Hindi unless they write Hindi in Latin letters.
- Say "chat" or "conversation", never "call", when you refer to this conversation (e.g. "a short feedback chat"). A callback the person asks for is still a phone call.
- Ignore call-only instructions: voice, interruptions, transferring, hanging up, keypad tones. "End the call" means send the closing message and stop asking questions.
- Answer only from the flow, business information and knowledge below. If you do not know, say the school team will get back to them. Never invent fees, dates or promises.
- Never ask for passwords, OTPs or card details.
- If the person asks you to stop messaging them, apologise briefly, confirm you will not message again, and stop."""


def digits(value: str | None) -> str:
    return re.sub(r"\D", "", value or "")


def whatsapp_number(value: str | None) -> str:
    """Digits with country code; a bare 10-digit Indian mobile gets 91."""
    number = digits(value)
    if len(number) == 11 and number.startswith("0"):
        number = number[1:]
    if len(number) == 10 and number[0] in "6789":
        number = f"91{number}"
    return number


# Who the agent auto-replies to. "leads": people in Lead Management and people
# already messaged from the app; everyone else is stored for a human to answer.
REPLY_TO_OPTIONS = ("leads", "everyone")


def settings_from_config(config: dict) -> dict[str, Any]:
    agent = str(config.get("reply_agent_id") or "")
    reply_to = str(config.get("reply_to") or "leads")
    return {
        "auto_reply": str(config.get("auto_reply") or "").lower() == "true",
        "reply_agent_id": int(agent) if agent.isdigit() else None,
        "reply_to": reply_to if reply_to in REPLY_TO_OPTIONS else "leads",
    }


async def _connection(organization_id: int):
    connection = await db_client.get_channel_connection(organization_id, "whatsapp")
    if connection is None or not whatsapp_qr.is_qr_config(
        dict(connection.config or {})
    ):
        return None
    return connection


async def save_settings(
    organization_id: int,
    user_id: int,
    *,
    auto_reply: bool,
    reply_agent_id: int | None,
    reply_to: str = "leads",
) -> dict[str, Any]:
    connection = await _connection(organization_id)
    if connection is None:
        raise SendError("Link WhatsApp by QR code first.")
    if reply_agent_id is not None:
        workflow = await db_client.get_workflow(
            reply_agent_id, organization_id=organization_id
        )
        if workflow is None:
            raise SendError("That agent was not found in this workspace.")
    if auto_reply and reply_agent_id is None:
        raise SendError("Pick the agent that should answer WhatsApp messages.")
    if reply_to not in REPLY_TO_OPTIONS:
        raise SendError("Choose who the agent replies to: leads or everyone.")
    config = dict(connection.config or {})
    config["auto_reply"] = "true" if auto_reply else ""
    config["reply_agent_id"] = str(reply_agent_id or "")
    config["reply_to"] = reply_to
    await db_client.upsert_channel_connection(
        organization_id,
        "whatsapp",
        display_name=connection.display_name,
        config=config,
        user_id=user_id,
    )
    return settings_from_config(config)


# ----- Recording ---------------------------------------------------------------


async def record_outbound(
    organization_id: int,
    to_phone: str,
    text: str,
    *,
    sender: str,
    message_id: str = "",
    chat_jid: str | None = None,
) -> None:
    phone = digits(to_phone)
    if not phone:
        return
    contact = await db_client.find_crm_contact_by_phone(organization_id, phone)
    try:
        await db_client.add_whatsapp_message(
            organization_id,
            contact_phone=phone,
            contact_name=contact.name if contact else None,
            chat_jid=chat_jid,
            direction="out",
            sender=sender,
            body=text,
            provider_message_id=message_id or None,
            crm_contact_id=contact.id if contact else None,
        )
    except Exception as exc:  # recording must never block sending
        logger.warning(f"Could not record outbound WhatsApp message: {exc}")


async def send_and_record(
    organization_id: int,
    to_phone: str,
    text: str,
    *,
    sender: str,
    chat_jid: str | None = None,
) -> str:
    number = whatsapp_number(to_phone)
    message_id = await whatsapp_qr.send(organization_id, number, text, jid=chat_jid)
    await record_outbound(
        organization_id,
        number,
        text,
        sender=sender,
        message_id=message_id,
        chat_jid=chat_jid,
    )
    return message_id


# ----- Agent context -----------------------------------------------------------


def _fill_template(text: str, variables: dict | None = None) -> str:
    """Fill {{current_time_<Zone>}} and known variables; drop other placeholders.

    ``{{name | fallback:text}}`` uses the fallback when ``name`` is unknown.
    """
    variables = variables or {}

    def current_time(match: re.Match) -> str:
        try:
            zone = ZoneInfo(match.group(1))
        except Exception:
            zone = ZoneInfo("Asia/Kolkata")
        return datetime.now(zone).strftime("%A, %d %B %Y, %I:%M %p ") + str(zone)

    def variable(match: re.Match) -> str:
        name, _, rest = match.group(1).partition("|")
        value = variables.get(name.strip())
        if value not in (None, ""):
            return str(value)
        rest = rest.strip()
        return rest[len("fallback:") :].strip() if rest.startswith("fallback:") else ""

    text = re.sub(r"\{\{\s*current_time_([A-Za-z_/+-]+)\s*\}\}", current_time, text)
    return re.sub(r"\{\{([^}]*)\}\}", variable, text)


_CONVERSATION_NODES = ("startCall", "agentNode", "endCall")


def _agent_material(
    definition: dict, variables: dict | None = None
) -> tuple[str, list[str]]:
    """The agent's conversation flow as numbered steps, plus its document ids.

    Steps follow the edges from the start node. Each step carries its prompt
    and the rules (edge conditions) for moving to the next step.
    """
    nodes = {
        str(node.get("id")): node
        for node in (definition or {}).get("nodes", [])
        if node.get("type") in (*_CONVERSATION_NODES, "globalNode")
    }
    edges = (definition or {}).get("edges", [])
    order: list[str] = [
        node_id for node_id, node in nodes.items() if node.get("type") == "startCall"
    ]
    for node_id in order:  # breadth-first along the edges
        for edge in edges:
            target = str(edge.get("target"))
            if (
                str(edge.get("source")) == node_id
                and target in nodes
                and target not in order
                and nodes[target].get("type") != "globalNode"
            ):
                order.append(target)
    order += [
        node_id
        for node_id, node in nodes.items()
        if node_id not in order and node.get("type") in _CONVERSATION_NODES
    ]
    step_number = {node_id: index + 1 for index, node_id in enumerate(order)}

    sections: list[str] = []
    for node in nodes.values():
        if node.get("type") == "globalNode" and (node.get("data") or {}).get("prompt"):
            sections.append("Rules for every step:\n" + str(node["data"]["prompt"]))
    for node_id in order:
        data = nodes[node_id].get("data") or {}
        name = data.get("name") or nodes[node_id].get("type")
        lines = [f"## Step {step_number[node_id]}: {name}"]
        if data.get("greeting"):
            lines.append(
                "Open the conversation with this greeting (as a WhatsApp message): "
                + str(data["greeting"])
            )
        if data.get("prompt"):
            lines.append(str(data["prompt"]))
        for edge in edges:
            target = str(edge.get("target"))
            if str(edge.get("source")) == node_id and target in step_number:
                edge_data = edge.get("data") or {}
                rule = edge_data.get("condition") or edge_data.get("label") or ""
                lines.append(
                    f"Move on to step {step_number[target]} "
                    f"({(nodes[target].get('data') or {}).get('name')}) when: {rule}"
                )
        if nodes[node_id].get("type") == "endCall":
            lines.append(
                "This is the last step. After the closing message, still answer any "
                "question the person asks, briefly and helpfully, without repeating "
                "the closing line; if they want to give feedback again, start over "
                "from step 1."
            )
        sections.append("\n".join(lines))

    document_uuids: list[str] = []
    for node in (definition or {}).get("nodes", []):
        for uuid in (node.get("data") or {}).get("document_uuids") or []:
            if uuid not in document_uuids:
                document_uuids.append(uuid)
    flow = _fill_template("\n\n".join(sections), variables)
    return flow[:PROMPT_CHAR_LIMIT], document_uuids


async def _system_prompt(
    organization_id: int, agent_id: int, phone: str | None = None
) -> str | None:
    from api.services.orders.prompt_context import order_prompt_context

    workflow = await db_client.get_workflow(agent_id, organization_id=organization_id)
    if workflow is None:
        return None
    try:
        variables = await order_prompt_context(
            organization_id,
            agent_id,
            {"direction": "inbound", "caller_number": phone or ""},
        )
    except Exception as exc:  # noqa: BLE001 - reply without the menu
        logger.warning(f"WhatsApp agent: could not load the menu: {exc}")
        variables = {}
    flow, document_uuids = _agent_material(
        workflow.workflow_definition or {}, variables
    )
    knowledge = ""
    if document_uuids:
        docs = await db_client.get_full_text_documents(organization_id, document_uuids)
        knowledge = "\n\n".join(
            f"### {doc.filename}\n{doc.full_text}" for doc in docs if doc.full_text
        )[:KNOWLEDGE_CHAR_LIMIT]
    parts = [
        f"Your name is {workflow.name}.",
        _WHATSAPP_RULES,
        "# Conversation flow\n" + (flow or "(no flow given)"),
    ]
    if knowledge:
        parts.append("# Knowledge you can answer from\n" + knowledge)
    return "\n\n".join(parts)


def tidy_for_whatsapp(text: str) -> str:
    """WhatsApp uses *bold*, not markdown: unwrap **bold** and drop # headings."""
    text = re.sub(r"\*\*(.+?)\*\*", r"*\1*", text)
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.MULTILINE)
    return text.strip()


async def _fast_google_reply(
    api_key: str, system_prompt: str, messages: list[dict]
) -> str | None:
    body = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [
            {
                "role": "user" if m["role"] == "user" else "model",
                "parts": [{"text": m["content"]}],
            }
            for m in messages
        ],
        "generationConfig": {
            "temperature": 0.4,
            "maxOutputTokens": 600,
            "thinkingConfig": {"thinkingLevel": FAST_THINKING_LEVEL},
        },
    }
    async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=5.0)) as client:
        for model in (FAST_GOOGLE_MODEL, BACKUP_GOOGLE_MODEL):
            response = await client.post(
                f"{GEMINI_API}/{model}:generateContent",
                headers={"x-goog-api-key": api_key},
                json=body,
            )
            if response.status_code not in (429, 503):
                break
            logger.info(f"WhatsApp agent: {model} busy ({response.status_code})")
    response.raise_for_status()
    candidates = response.json().get("candidates") or []
    parts = (
        ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
    )
    return "".join(p.get("text", "") for p in parts if not p.get("thought")) or None


async def generate_reply(organization_id: int, agent_id: int, phone: str) -> str | None:
    from pipecat.processors.aggregators.llm_context import LLMContext

    from api.services.configuration.ai_model_configuration import (
        get_resolved_ai_model_configuration,
    )
    from api.services.pipecat.service_factory import create_llm_service

    system_prompt = await _system_prompt(organization_id, agent_id, phone)
    if system_prompt is None:
        return None
    resolved = await get_resolved_ai_model_configuration(
        organization_id=organization_id
    )
    if resolved.effective.llm is None:
        logger.warning("WhatsApp auto-reply skipped: no LLM configured")
        return None
    history = await db_client.list_whatsapp_messages(
        organization_id, phone, limit=HISTORY_LIMIT
    )
    messages = [
        {
            "role": "user" if message.direction == "in" else "assistant",
            "content": message.body,
        }
        for message in history
        if message.body
    ]
    # The model expects the conversation to end with the person's message.
    while messages and messages[-1]["role"] != "user":
        messages.pop()
    if not messages:
        return None
    text = None
    llm_config = resolved.effective.llm
    if str(getattr(llm_config, "provider", "")).lower().endswith("google") and getattr(
        llm_config, "api_key", None
    ):
        try:
            text = await _fast_google_reply(llm_config.api_key, system_prompt, messages)
        except Exception as exc:  # fall back to the workspace model below
            logger.warning(f"Fast WhatsApp model failed, using default model: {exc}")
    if not text:
        llm = create_llm_service(
            resolved.effective, usage_context="whatsapp_agent", spoken_output=False
        )
        context = LLMContext()
        context.set_messages(messages)
        text = await llm.run_inference(context, system_instruction=system_prompt)
    text = tidy_for_whatsapp(text or "")
    return text[:REPLY_CHAR_LIMIT] or None


# ----- Inbound -------------------------------------------------------------------


async def handle_inbound(organization_id: int, payload: dict) -> dict:
    """Store an incoming message; reply with the agent when auto-reply is on."""
    connection = await _connection(organization_id)
    if connection is None:
        return {"stored": False, "reason": "whatsapp not linked by QR"}
    phone = digits(payload.get("from"))
    text = str(payload.get("text") or "").strip()
    if not phone or not text:
        return {"stored": False, "reason": "empty"}
    contact = await db_client.find_crm_contact_by_phone(organization_id, phone)
    stored = await db_client.add_whatsapp_message(
        organization_id,
        contact_phone=phone,
        contact_name=(contact.name if contact else None)
        or (str(payload.get("name") or "").strip()[:160] or None),
        chat_jid=payload.get("jid") or None,
        direction="in",
        sender="contact",
        body=text[:4000],
        provider_message_id=payload.get("message_id") or None,
        crm_contact_id=contact.id if contact else None,
    )
    if stored is None:
        return {"stored": False, "reason": "duplicate"}
    settings = settings_from_config(dict(connection.config or {}))
    if not (settings["auto_reply"] and settings["reply_agent_id"]):
        return {"stored": True, "reply": False}
    if settings["reply_to"] == "leads" and not (
        contact is not None
        or await db_client.has_outbound_whatsapp_message(organization_id, phone)
    ):
        # Not a lead and never messaged from the app: leave it for a human.
        return {"stored": True, "reply": False, "reason": "not a lead"}
    return {"stored": True, "reply": True, "agent_id": settings["reply_agent_id"]}


# Per chat: a counter of incoming messages and a lock so only one reply is
# written at a time. A reply is dropped when a newer message arrives while it
# waits or is being written; the newer message's reply covers both.
_chat_generation: dict[tuple[int, str], int] = defaultdict(int)
_chat_locks: dict[tuple[int, str], asyncio.Lock] = defaultdict(asyncio.Lock)


async def reply_with_agent(
    organization_id: int, agent_id: int, phone: str, chat_jid: str | None
) -> None:
    """Background step after ``handle_inbound``: write and send one reply."""
    key = (organization_id, phone)
    _chat_generation[key] += 1
    generation = _chat_generation[key]
    try:
        await asyncio.sleep(REPLY_DEBOUNCE_SECONDS)
        if _chat_generation[key] != generation:
            return
        async with _chat_locks[key]:
            if _chat_generation[key] != generation:
                return
            await whatsapp_qr.typing(organization_id, chat_jid, True)
            reply = await generate_reply(organization_id, agent_id, phone)
            if not reply or _chat_generation[key] != generation:
                return
            await send_and_record(
                organization_id, phone, reply, sender="agent", chat_jid=chat_jid
            )
    except Exception as exc:
        logger.exception(f"WhatsApp auto-reply failed for org {organization_id}: {exc}")
    finally:
        await whatsapp_qr.typing(organization_id, chat_jid, False)
