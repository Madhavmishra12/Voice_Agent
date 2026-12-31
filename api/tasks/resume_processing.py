"""ARQ task: parse an uploaded resume into a candidate profile."""

from api.services.recruitment.pipeline import process_resume as _process_resume


async def process_resume(ctx, resume_id: int, organization_id: int):
    await _process_resume(organization_id, resume_id)
