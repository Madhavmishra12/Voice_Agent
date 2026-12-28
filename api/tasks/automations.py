"""ARQ task: execute (or resume) one agentic automation run."""

from api.services.automations.engine import run_automation_job


async def run_automation(_ctx, run_id: int) -> None:
    await run_automation_job(run_id)
