"""
Admin Finishes Routes

CRUD operations for product finishes
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.dependencies import get_current_admin
from backend.api.v1.schemas.admin import FinishCreate, FinishUpdate
from backend.database.base import get_db
from backend.models.chair import Finish
from backend.models.company import AdminUser
from backend.utils.serializers import orm_to_dict
from backend.utils.static_content_exporter import export_content_after_update

router = APIRouter()


async def _ensure_code_free(
    db: AsyncSession, code: Optional[str], exclude_id: Optional[int] = None
) -> None:
    """A real finish code must be unique; say which finish already has it."""
    if not code:
        return
    stmt = select(Finish).where(Finish.finish_code == code)
    if exclude_id is not None:
        stmt = stmt.where(Finish.id != exclude_id)
    taken = (await db.execute(stmt)).scalars().first()
    if taken:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Finish code '{code}' is already used by '{taken.name}'. "
            "Use a different code or leave it blank.",
        )


@router.get("")
async def get_finishes(
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """
    Get all active finishes
    """
    query = (
        select(Finish)
        .where(Finish.is_active)
        .order_by(Finish.display_order, Finish.name)
    )
    
    result = await db.execute(query)
    finishes = result.scalars().all()
    
    return {
        "items": [
            {
                "id": finish.id,
                "name": finish.name,
                "finish_code": finish.finish_code,
                "finish_type": finish.finish_type,
                "grade": getattr(finish, "grade", "Standard"),
                "color_hex": finish.color_hex,
                "image_url": finish.image_url,
                "additional_cost": finish.additional_cost,
                "is_custom": finish.is_custom,
                "is_to_match": finish.is_to_match,
            }
            for finish in finishes
        ]
    }


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    summary="Create finish (Admin)",
    description="Create a new finish option"
)
async def create_finish(
    finish_data: FinishCreate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """Create a new finish. Admin only."""
    await _ensure_code_free(db, finish_data.finish_code)
    finish = Finish(**finish_data.dict())

    db.add(finish)
    await db.commit()
    await db.refresh(finish)
    await export_content_after_update("finishes", db)
    return orm_to_dict(finish)


@router.put(
    "/{finish_id}",
    summary="Update finish (Admin)",
    description="Update an existing finish"
)
async def update_finish(
    finish_id: int,
    finish_data: FinishUpdate,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Finish).where(Finish.id == finish_id)
    result = await db.execute(stmt)
    finish = result.scalar_one_or_none()

    if not finish:
        raise HTTPException(status_code=404, detail=f"Finish {finish_id} not found")

    # Update only provided fields
    update_data = finish_data.dict(exclude_unset=True)
    if "finish_code" in update_data:
        await _ensure_code_free(db, update_data["finish_code"], exclude_id=finish.id)
    for field, value in update_data.items():
        setattr(finish, field, value)

    await db.commit()
    await db.refresh(finish)
    await export_content_after_update("finishes", db)
    return orm_to_dict(finish)


@router.delete(
    "/{finish_id}",
    response_model=None,
    summary="Delete finish (Admin)",
    description="Delete a finish (soft delete by marking inactive)",
)
async def delete_finish(
    finish_id: int,
    hard_delete: bool = Query(False, description="Permanently delete (use with caution)"),
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Finish).where(Finish.id == finish_id)
    result = await db.execute(stmt)
    finish = result.scalar_one_or_none()

    if not finish:
        raise HTTPException(status_code=404, detail=f"Finish {finish_id} not found")

    if hard_delete:
        await db.delete(finish)
    else:
        finish.is_active = False

    await db.commit()
    await export_content_after_update("finishes", db)
    return {"message": f"Finish '{finish.name}' {'deleted' if hard_delete else 'deactivated'} successfully"}
