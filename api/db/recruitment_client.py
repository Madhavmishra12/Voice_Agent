"""Candidate database: resumes, candidates and their profile sections.

Every query is scoped to one organization.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, or_
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import (
    CandidateCertificationModel,
    CandidateEducationModel,
    CandidateExperienceModel,
    CandidateModel,
    CandidateSkillModel,
    ResumeModel,
)

SECTION_MODELS = {
    "experiences": CandidateExperienceModel,
    "education": CandidateEducationModel,
    "certifications": CandidateCertificationModel,
    "skills": CandidateSkillModel,
}


class RecruitmentClient(BaseDBClient):
    # ---- Resumes ---------------------------------------------------------

    async def create_resume(
        self, organization_id: int, values: dict[str, Any]
    ) -> ResumeModel:
        async with self.async_session() as session:
            resume = ResumeModel(organization_id=organization_id, **values)
            session.add(resume)
            await session.commit()
            await session.refresh(resume)
            return resume

    async def get_resume(
        self, resume_id: int, organization_id: int
    ) -> ResumeModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ResumeModel).where(
                    ResumeModel.id == resume_id,
                    ResumeModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def list_resumes(
        self,
        organization_id: int,
        *,
        statuses: list[str] | None = None,
        candidate_id: int | None = None,
        limit: int = 100,
    ) -> list[ResumeModel]:
        query = select(ResumeModel).where(
            ResumeModel.organization_id == organization_id
        )
        if statuses:
            query = query.where(ResumeModel.status.in_(statuses))
        if candidate_id is not None:
            query = query.where(ResumeModel.candidate_id == candidate_id)
        query = query.order_by(
            ResumeModel.created_at.desc(), ResumeModel.id.desc()
        ).limit(limit)
        async with self.async_session() as session:
            result = await session.execute(query)
            return list(result.scalars().all())

    async def resume_status_counts(self, organization_id: int) -> dict[str, int]:
        async with self.async_session() as session:
            result = await session.execute(
                select(ResumeModel.status, func.count(ResumeModel.id))
                .where(ResumeModel.organization_id == organization_id)
                .group_by(ResumeModel.status)
            )
            return {status: count for status, count in result.all()}

    async def update_resume(
        self, resume_id: int, organization_id: int, values: dict[str, Any]
    ) -> ResumeModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ResumeModel).where(
                    ResumeModel.id == resume_id,
                    ResumeModel.organization_id == organization_id,
                )
            )
            resume = result.scalar_one_or_none()
            if resume is None:
                return None
            for key, value in values.items():
                setattr(resume, key, value)
            await session.commit()
            await session.refresh(resume)
            return resume

    async def find_resume_by_hash(
        self,
        organization_id: int,
        *,
        file_hash: str | None = None,
        text_hash: str | None = None,
        exclude_id: int | None = None,
    ) -> ResumeModel | None:
        """The earliest parsed (or in-progress) resume with the same content."""
        conditions = []
        if file_hash:
            conditions.append(ResumeModel.file_hash == file_hash)
        if text_hash:
            conditions.append(ResumeModel.text_hash == text_hash)
        if not conditions:
            return None
        query = select(ResumeModel).where(
            ResumeModel.organization_id == organization_id,
            or_(*conditions),
            ResumeModel.status.in_(["parsed", "processing", "pending"]),
        )
        if exclude_id is not None:
            query = query.where(ResumeModel.id != exclude_id)
        query = query.order_by(ResumeModel.id).limit(1)
        async with self.async_session() as session:
            result = await session.execute(query)
            return result.scalar_one_or_none()

    async def storage_key_in_use(self, organization_id: int, storage_key: str) -> bool:
        async with self.async_session() as session:
            found = await session.scalar(
                select(ResumeModel.id)
                .where(
                    ResumeModel.organization_id == organization_id,
                    ResumeModel.storage_key == storage_key,
                )
                .limit(1)
            )
            return found is not None

    async def delete_resume(
        self, resume_id: int, organization_id: int
    ) -> ResumeModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ResumeModel).where(
                    ResumeModel.id == resume_id,
                    ResumeModel.organization_id == organization_id,
                )
            )
            resume = result.scalar_one_or_none()
            if resume is None:
                return None
            await session.delete(resume)
            await session.commit()
            return resume

    # ---- Candidates ------------------------------------------------------

    async def find_candidate_by_contact(
        self, organization_id: int, *, emails: list[str], phones: list[str]
    ) -> CandidateModel | None:
        conditions = []
        if emails:
            conditions.append(CandidateModel.email.in_(emails))
        if phones:
            conditions.append(CandidateModel.phone.in_(phones))
        if not conditions:
            return None
        async with self.async_session() as session:
            result = await session.execute(
                select(CandidateModel)
                .where(
                    CandidateModel.organization_id == organization_id, or_(*conditions)
                )
                .order_by(CandidateModel.id)
                .limit(1)
            )
            return result.scalar_one_or_none()

    async def get_candidate(
        self, candidate_id: int, organization_id: int
    ) -> CandidateModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(CandidateModel).where(
                    CandidateModel.id == candidate_id,
                    CandidateModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def get_candidate_sections(
        self, candidate_id: int, organization_id: int
    ) -> dict[str, list]:
        sections: dict[str, list] = {}
        async with self.async_session() as session:
            for name, model in SECTION_MODELS.items():
                query = select(model).where(
                    model.candidate_id == candidate_id,
                    model.organization_id == organization_id,
                )
                order = model.position if hasattr(model, "position") else model.id
                result = await session.execute(query.order_by(order, model.id))
                sections[name] = list(result.scalars().all())
        return sections

    async def list_candidates(
        self,
        organization_id: int,
        *,
        search: str | None = None,
        skills: list[str] | None = None,
        min_experience_months: int | None = None,
        max_experience_months: int | None = None,
        location: str | None = None,
        status: str | None = None,
        needs_review: bool | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[CandidateModel], int, dict[int, list[str]]]:
        """Candidates matching the filters, the total count, and each one's skills."""
        query = select(CandidateModel).where(
            CandidateModel.organization_id == organization_id
        )
        if search:
            pattern = f"%{search.strip()}%"
            query = query.where(
                or_(
                    CandidateModel.full_name.ilike(pattern),
                    CandidateModel.email.ilike(pattern),
                    CandidateModel.phone.ilike(pattern),
                    CandidateModel.headline.ilike(pattern),
                    CandidateModel.current_title.ilike(pattern),
                    CandidateModel.current_company.ilike(pattern),
                )
            )
        for skill in skills or []:
            query = query.where(
                select(CandidateSkillModel.id)
                .where(
                    CandidateSkillModel.candidate_id == CandidateModel.id,
                    CandidateSkillModel.organization_id == organization_id,
                    CandidateSkillModel.normalized == skill,
                )
                .exists()
            )
        if min_experience_months is not None:
            query = query.where(
                CandidateModel.total_experience_months >= min_experience_months
            )
        if max_experience_months is not None:
            query = query.where(
                CandidateModel.total_experience_months <= max_experience_months
            )
        if location:
            query = query.where(
                CandidateModel.current_location.ilike(f"%{location.strip()}%")
            )
        if status:
            query = query.where(CandidateModel.status == status)
        if needs_review is not None:
            query = query.where(CandidateModel.needs_review.is_(needs_review))

        async with self.async_session() as session:
            total = await session.scalar(
                select(func.count()).select_from(query.subquery())
            )
            result = await session.execute(
                query.order_by(
                    CandidateModel.updated_at.desc(), CandidateModel.id.desc()
                )
                .limit(limit)
                .offset(offset)
            )
            candidates = list(result.scalars().all())
            skill_map: dict[int, list[str]] = {c.id: [] for c in candidates}
            if candidates:
                rows = await session.execute(
                    select(CandidateSkillModel.candidate_id, CandidateSkillModel.name)
                    .where(
                        CandidateSkillModel.organization_id == organization_id,
                        CandidateSkillModel.candidate_id.in_(list(skill_map)),
                        CandidateSkillModel.category.in_(
                            ["technical", "tool", "domain"]
                        ),
                    )
                    .order_by(
                        CandidateSkillModel.months.desc().nullslast(),
                        CandidateSkillModel.id,
                    )
                )
                for candidate_id, name in rows.all():
                    skill_map[candidate_id].append(name)
            return candidates, int(total or 0), skill_map

    async def save_parsed_resume(
        self,
        organization_id: int,
        resume_id: int,
        *,
        candidate_id: int | None,
        candidate_values: dict[str, Any],
        sections: dict[str, list[dict[str, Any]]] | None,
        resume_values: dict[str, Any],
    ) -> CandidateModel:
        """Create or update the candidate, replace sections, and link the resume.

        Runs in one transaction so a profile is never half-written.
        """
        async with self.async_session() as session:
            if candidate_id is None:
                candidate = CandidateModel(
                    organization_id=organization_id, **candidate_values
                )
                session.add(candidate)
                await session.flush()
            else:
                result = await session.execute(
                    select(CandidateModel).where(
                        CandidateModel.id == candidate_id,
                        CandidateModel.organization_id == organization_id,
                    )
                )
                candidate = result.scalar_one()
                for key, value in candidate_values.items():
                    setattr(candidate, key, value)
            if sections is not None:
                for name, rows in sections.items():
                    model = SECTION_MODELS[name]
                    await session.execute(
                        delete(model).where(
                            model.candidate_id == candidate.id,
                            model.organization_id == organization_id,
                        )
                    )
                    for row in rows:
                        session.add(
                            model(
                                organization_id=organization_id,
                                candidate_id=candidate.id,
                                **row,
                            )
                        )
            candidate.latest_resume_id = resume_id
            result = await session.execute(
                select(ResumeModel).where(
                    ResumeModel.id == resume_id,
                    ResumeModel.organization_id == organization_id,
                )
            )
            resume = result.scalar_one()
            for key, value in {**resume_values, "candidate_id": candidate.id}.items():
                setattr(resume, key, value)
            await session.commit()
            await session.refresh(candidate)
            return candidate

    async def update_candidate(
        self,
        candidate_id: int,
        organization_id: int,
        values: dict[str, Any],
        *,
        sections: dict[str, list[dict[str, Any]]] | None = None,
    ) -> CandidateModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(CandidateModel).where(
                    CandidateModel.id == candidate_id,
                    CandidateModel.organization_id == organization_id,
                )
            )
            candidate = result.scalar_one_or_none()
            if candidate is None:
                return None
            for key, value in values.items():
                setattr(candidate, key, value)
            for name, rows in (sections or {}).items():
                model = SECTION_MODELS[name]
                await session.execute(
                    delete(model).where(
                        model.candidate_id == candidate.id,
                        model.organization_id == organization_id,
                    )
                )
                for row in rows:
                    session.add(
                        model(
                            organization_id=organization_id,
                            candidate_id=candidate.id,
                            **row,
                        )
                    )
            candidate.updated_at = datetime.now(UTC)
            await session.commit()
            await session.refresh(candidate)
            return candidate

    async def delete_candidate(
        self, candidate_id: int, organization_id: int
    ) -> list[str] | None:
        """Delete the candidate and their resumes; return the files to remove."""
        async with self.async_session() as session:
            result = await session.execute(
                select(CandidateModel).where(
                    CandidateModel.id == candidate_id,
                    CandidateModel.organization_id == organization_id,
                )
            )
            candidate = result.scalar_one_or_none()
            if candidate is None:
                return None
            keys = await session.execute(
                select(ResumeModel.storage_key).where(
                    ResumeModel.candidate_id == candidate_id,
                    ResumeModel.organization_id == organization_id,
                )
            )
            storage_keys = [key for (key,) in keys.all()]
            await session.execute(
                delete(ResumeModel).where(
                    ResumeModel.candidate_id == candidate_id,
                    ResumeModel.organization_id == organization_id,
                )
            )
            await session.delete(candidate)
            await session.commit()
            return storage_keys
