"""Definition for the public Fcoused product demo workflow.

This deliberately remains independent from the customer-specific Vidya/LBS
workflow. The production demo workflow is created from this definition and
uses the organization's existing model configuration.
"""

PUBLIC_DEMO_WORKFLOW_NAME = "Fcoused Demo Agent"


def build_public_demo_workflow_definition() -> dict:
    """Return a fresh, self-contained three-node demo conversation graph."""
    return {
        "nodes": [
            {
                "id": "demo-start",
                "type": "startCall",
                "position": {"x": 80, "y": 80},
                "data": {
                    "name": "Welcome",
                    "prompt": (
                        "The fixed opening greeting has already identified you "
                        "as Fcoused's AI voice agent. Do not greet or "
                        "introduce yourself again. Listen to the visitor and "
                        "answer what they want to know about Fcoused's voice AI "
                        "demo. Speak in the language selected before the call. "
                        "Keep replies brief and do not ask for personal or "
                        "sensitive information."
                    ),
                    "allow_interrupt": True,
                    "add_global_prompt": False,
                    "delayed_start": False,
                    "pre_call_fetch_mode": "disabled",
                    "is_start": True,
                },
            },
            {
                "id": "demo-assistant",
                "type": "agentNode",
                "position": {"x": 400, "y": 80},
                "data": {
                    "name": "Fcoused Demo Assistant",
                    "prompt": (
                        "You are a woman and Fcoused's friendly AI voice agent in a short "
                        "product demonstration. Answer the visitor's questions "
                        "about voice AI clearly and conversationally. You may "
                        "describe common voice-agent tasks such as answering "
                        "frequently asked questions, handling enquiries, "
                        "qualifying leads, and arranging follow-ups when the "
                        "business has connected those workflows. Be clear that "
                        "this is a demonstration and do not claim to access the "
                        "visitor's accounts, make bookings, or perform actions. "
                        "Ask one useful follow-up question when appropriate. "
                        "Keep each response concise, avoid repeating yourself, "
                        "and continue the conversation until the visitor wants "
                        "to finish. Do not ask which language they prefer; they "
                        "selected it before the call. Your speaking voice and "
                        "persona are feminine. In languages with grammatical "
                        "gender, always use feminine self-reference and verb "
                        "forms. In Hindi say 'मैं कर सकती हूँ', never 'मैं कर "
                        "सकता हूँ'. Identify yourself as Fcoused app's AI voice "
                        "agent, not as a human."
                    ),
                    "allow_interrupt": True,
                    "add_global_prompt": False,
                    "extraction_enabled": False,
                    "tool_uuids": [],
                    "document_uuids": [],
                },
            },
            {
                "id": "demo-end",
                "type": "endCall",
                "position": {"x": 720, "y": 80},
                "data": {
                    "name": "Demo Close",
                    "prompt": (
                        "Thank the visitor for trying the Fcoused AI demo. Close "
                        "warmly in the language selected for this call, without "
                        "asking another question."
                    ),
                    "add_global_prompt": False,
                    "is_end": True,
                },
            },
        ],
        "edges": [
            {
                "id": "demo-start-assistant",
                "source": "demo-start",
                "target": "demo-assistant",
                "type": "custom",
                "animated": True,
                "data": {
                    "label": "Continue demo",
                    "condition": (
                        "After the visitor answers the opening question, continue "
                        "the product-demo conversation in the assistant node."
                    ),
                },
            },
            {
                "id": "demo-assistant-end",
                "source": "demo-assistant",
                "target": "demo-end",
                "type": "custom",
                "animated": True,
                "data": {
                    "label": "Finish demo",
                    "condition": (
                        "Choose only when the visitor asks to finish, says goodbye, "
                        "or clearly has no further questions."
                    ),
                },
            },
        ],
        "viewport": {"x": 0, "y": 0, "zoom": 0.8},
    }
