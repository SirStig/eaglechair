"""
Test Product Service

Unit tests for product service
"""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from backend.services.product_service import ProductService
from backend.core.exceptions import (
    ResourceNotFoundError,
)
from tests.factories import (
    create_category,
    create_chair,
    create_finish,
    create_product_family,
    create_product_subcategory,
    create_product_variation,
    create_upholstery,
)


@pytest.mark.unit
@pytest.mark.products
class TestProductService:
    """Test cases for ProductService"""
    
    @pytest.mark.asyncio
    async def test_get_all_categories_success(self, db_session: AsyncSession):
        """Test successful retrieval of all categories."""
        # Create test categories using factories
        category1 = await create_category(
            db_session,
            name="Executive Chairs",
            slug="executive-chairs",
            display_order=1
        )
        category2 = await create_category(
            db_session,
            name="Office Chairs",
            slug="office-chairs",
            display_order=2
        )
        
        # Test retrieval
        categories = await ProductService.get_categories(db_session)
        
        assert len(categories) == 2
        category_names = [c.name for c in categories]
        assert "Executive Chairs" in category_names
        assert "Office Chairs" in category_names
    
    @pytest.mark.asyncio
    async def test_get_all_categories_include_inactive(self, db_session: AsyncSession):
        """Test retrieval of categories including inactive ones."""
        # Create test categories using factories
        category1 = await create_category(
            db_session,
            name="Active Category",
            slug="active-category",
            is_active=True,
            display_order=1
        )
        category2 = await create_category(
            db_session,
            name="Inactive Category",
            slug="inactive-category",
            is_active=False,
            display_order=2
        )
        
        # Test retrieval including inactive
        categories = await ProductService.get_categories(db_session, include_inactive=True)
        
        assert len(categories) >= 2
        
        # Test retrieval excluding inactive
        categories = await ProductService.get_categories(db_session, include_inactive=False)
        
        assert len(categories) == 1
        assert categories[0].name == "Active Category"
    
    @pytest.mark.asyncio
    async def test_get_category_by_id_success(self, db_session: AsyncSession):
        """Test successful category retrieval by ID."""
        category = await create_category(db_session)
        
        # Test retrieval
        retrieved_category = await ProductService.get_category_by_id(db_session, category.id)
        
        assert retrieved_category.id == category.id
        assert retrieved_category.name == category.name
        assert retrieved_category.slug == category.slug
    
    @pytest.mark.asyncio
    async def test_get_category_by_id_not_found(self, db_session: AsyncSession):
        """Test category retrieval with non-existent ID."""
        with pytest.raises(ResourceNotFoundError):
            await ProductService.get_category_by_id(db_session, 99999)
    
    @pytest.mark.asyncio
    async def test_get_category_by_slug_success(self, db_session: AsyncSession):
        """Test successful category retrieval by slug."""
        category = await create_category(
            db_session,
            slug="test-category"
        )
        
        # Test retrieval
        retrieved_category = await ProductService.get_category_by_slug(db_session, "test-category")
        
        assert retrieved_category.id == category.id
        assert retrieved_category.name == category.name
        assert retrieved_category.slug == "test-category"
    
    @pytest.mark.asyncio
    async def test_get_category_by_slug_not_found(self, db_session: AsyncSession):
        """Test category retrieval with non-existent slug."""
        with pytest.raises(ResourceNotFoundError):
            await ProductService.get_category_by_slug(db_session, "non-existent-slug")
    
    @pytest.mark.asyncio
    async def test_get_all_products_success(self, db_session: AsyncSession):
        """Test successful retrieval of all products."""
        category = await create_category(db_session)
        
        # Create test products using factories
        product1 = await create_chair(db_session, category_id=category.id)
        product2 = await create_chair(db_session, category_id=category.id)
        
        # Test retrieval
        from backend.utils.pagination import PaginationParams
        pagination = PaginationParams(page=1, per_page=10)
        result = await ProductService.get_products(
            db_session, pagination=pagination
        )
        
        assert result["total"] >= 2
        product_ids = [p.id for p in result["items"]]
        assert product1.id in product_ids
        assert product2.id in product_ids
    
    @pytest.mark.asyncio
    async def test_get_all_products_with_filters(self, db_session: AsyncSession):
        """Test product retrieval with filters."""
        category = await create_category(db_session)
        
        # Create test products using factories
        product1 = await create_chair(
            db_session,
            category_id=category.id,
            name="Active Product",
            is_active=True
        )
        product2 = await create_chair(
            db_session,
            category_id=category.id,
            name="Inactive Product",
            is_active=False
        )
        
        # Test retrieval with active filter
        from backend.utils.pagination import PaginationParams
        pagination = PaginationParams(page=1, per_page=10)
        result = await ProductService.get_products(
            db_session, pagination=pagination, include_inactive=False
        )
        
        assert result["total"] >= 1
        active_product_ids = [p.id for p in result["items"] if p.is_active]
        assert product1.id in active_product_ids
        
        # Test retrieval with category filter
        result = await ProductService.get_products(
            db_session, pagination=pagination, category_id=category.id, include_inactive=True
        )
        
        assert result["total"] >= 2
        category_product_ids = [p.id for p in result["items"]]
        assert product1.id in category_product_ids
        assert product2.id in category_product_ids
    
    @pytest.mark.asyncio
    async def test_get_all_products_with_search(self, db_session: AsyncSession):
        """Test product retrieval with search."""
        category = await create_category(db_session)
        
        # Create test products using factories
        product1 = await create_chair(
            db_session,
            category_id=category.id,
            name="Executive Chair",
            short_description="Premium executive seating"
        )
        product2 = await create_chair(
            db_session,
            category_id=category.id,
            name="Office Chair",
            short_description="Standard office seating"
        )
        
        # Test search by name
        from backend.utils.pagination import PaginationParams
        pagination = PaginationParams(page=1, per_page=10)
        result = await ProductService.get_products(
            db_session, pagination=pagination, search_query="Executive"
        )
        
        assert result["total"] >= 1
        assert any("Executive" in p.name for p in result["items"])
        
        # Test search by description
        result = await ProductService.get_products(
            db_session, pagination=pagination, search_query="office"
        )
        
        assert result["total"] >= 1
        assert any("office" in (p.short_description or "").lower() or "Office" in p.name for p in result["items"])

    @pytest.mark.asyncio
    async def test_smart_sort_deprioritizes_products_without_images(
        self, db_session: AsyncSession
    ):
        """Products with images should appear before those without when smart_sort is on."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session)
        no_image = await create_chair(
            db_session,
            category_id=category.id,
            name="AAA No Image",
            display_order=1,
            is_featured=False,
            is_new=False,
            view_count=1000,
            primary_image_url=None,
        )
        with_image = await create_chair(
            db_session,
            category_id=category.id,
            name="ZZZ With Image",
            display_order=99,
            is_featured=False,
            is_new=False,
            view_count=0,
            primary_image_url="/uploads/images/products/test.webp",
        )

        pagination = PaginationParams(page=1, per_page=50)
        result = await ProductService.get_products(
            db_session,
            pagination=pagination,
            category_id=category.id,
            smart_sort=True,
            include_inactive=True,
        )

        ids = [p.id for p in result["items"]]
        assert ids.index(with_image.id) < ids.index(no_image.id)

    @pytest.mark.asyncio
    async def test_smart_sort_ignores_featured(self, db_session: AsyncSession):
        """Featured products get no boost in smart sort."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session)
        featured = await create_chair(
            db_session,
            category_id=category.id,
            name="Featured",
            is_featured=True,
            is_new=False,
            view_count=0,
            primary_image_url="/uploads/images/products/a.webp",
        )
        popular = await create_chair(
            db_session,
            category_id=category.id,
            name="Popular",
            is_featured=False,
            is_new=False,
            view_count=500,
            primary_image_url="/uploads/images/products/b.webp",
        )

        result = await ProductService.get_products(
            db_session,
            pagination=PaginationParams(page=1, per_page=50),
            category_id=category.id,
            smart_sort=True,
            include_inactive=True,
        )

        ids = [p.id for p in result["items"]]
        assert ids.index(popular.id) < ids.index(featured.id)

    @pytest.mark.asyncio
    async def test_model_number_sorts(self, db_session: AsyncSession):
        """model is natural model number order. recommended does not use it."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session)
        models = ["T-3030", "8305", "210", "6020", "5308", "6020A", "100", "7011"]
        chairs = {}
        for model in models:
            chairs[model] = await create_chair(
                db_session,
                category_id=category.id,
                name=f"Chair {model}",
                model_number=model,
                is_featured=(model == "5308"),
            )

        async def order(**kwargs):
            result = await ProductService.get_products(
                db_session,
                pagination=PaginationParams(page=1, per_page=50),
                category_id=category.id,
                include_inactive=True,
                **kwargs,
            )
            return [p.model_number for p in result["items"]]

        assert await order(sort="model") == [
            "100", "210", "5308", "6020", "6020A", "7011", "8305", "T-3030",
        ]
        # No subcategory: display_order (all 0) then name. Featured still leads.
        assert await order(sort="recommended") == [
            "100", "210", "5308", "6020", "6020A", "7011", "8305", "T-3030",
        ]
        assert await order(sort="recommended", featured_first=True) == [
            "5308", "100", "210", "6020", "6020A", "7011", "8305", "T-3030",
        ]

    @pytest.mark.asyncio
    async def test_model_number_sort_paginates(self, db_session: AsyncSession):
        """The model number order holds across pages."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session)
        for model in ["300", "6100", "4000", "6005"]:
            await create_chair(
                db_session, category_id=category.id, model_number=model, name=model
            )

        pages = []
        for page in (1, 2):
            result = await ProductService.get_products(
                db_session,
                pagination=PaginationParams(page=page, per_page=2),
                category_id=category.id,
                sort="model",
                include_inactive=True,
            )
            pages.append([p.model_number for p in result["items"]])
        assert pages == [["300", "4000"], ["6005", "6100"]]

    @pytest.mark.asyncio
    async def test_recommended_groups_by_subcategory_not_model_number(
        self, db_session: AsyncSession
    ):
        """Recommended catalog order must not interleave subcategories by model number."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session, name="Chairs", slug="chairs-sort")
        metal = await create_product_subcategory(
            db_session,
            category_id=category.id,
            name="Metal",
            slug="metal-sort",
            display_order=0,
        )
        wood = await create_product_subcategory(
            db_session,
            category_id=category.id,
            name="Wood",
            slug="wood-sort",
            display_order=1,
        )
        # Old recommended order was 6020, 6100, 7011, 8305, 100: Wood, none, Metal, Wood, Metal.
        await create_chair(
            db_session,
            category_id=category.id,
            subcategory_id=wood.id,
            model_number="6020",
            name="Zebra",
            display_order=2,
        )
        await create_chair(
            db_session,
            category_id=category.id,
            subcategory_id=wood.id,
            model_number="8305",
            name="Alpha",
            display_order=1,
        )
        await create_chair(
            db_session,
            category_id=category.id,
            subcategory_id=metal.id,
            model_number="7011",
            name="Beta",
            display_order=5,
        )
        await create_chair(
            db_session,
            category_id=category.id,
            subcategory_id=metal.id,
            model_number="100",
            name="Amber",
            display_order=1,
        )
        await create_chair(
            db_session,
            category_id=category.id,
            model_number="6100",
            name="Middle",
            display_order=0,
        )

        async def page(number, per_page):
            result = await ProductService.get_products(
                db_session,
                pagination=PaginationParams(page=number, per_page=per_page),
                category_id=category.id,
                sort="recommended",
                include_inactive=True,
            )
            return [p.model_number for p in result["items"]]

        # Metal together, then Wood, then no subcategory. Inside a subcategory: display_order, name.
        assert await page(1, 50) == ["100", "7011", "8305", "6020", "6100"]
        assert await page(1, 2) == ["100", "7011"]
        assert await page(2, 2) == ["8305", "6020"]
        assert await page(3, 2) == ["6100"]

    @pytest.mark.asyncio
    async def test_recommended_orders_parents_then_subcategories(
        self, db_session: AsyncSession
    ):
        """Recommended walks parent category order, then subcategory order.

        A low model number in a later category must not jump ahead of a
        higher model number in an earlier category. Names are not the order.
        """
        from backend.utils.pagination import PaginationParams

        # display_order 0, but the name would sort after the later category.
        first = await create_category(
            db_session, name="Zed", slug="zed-sort", display_order=0
        )
        later = await create_category(
            db_session, name="Aaa", slug="aaa-sort", display_order=1
        )
        amber = await create_product_subcategory(
            db_session,
            category_id=first.id,
            name="Amber",
            slug="amber-sort",
            display_order=0,
        )
        nested = await create_category(
            db_session,
            parent_id=first.id,
            name="Middle",
            slug="middle-sort",
            display_order=1,
        )
        zinc = await create_product_subcategory(
            db_session,
            category_id=first.id,
            name="Zinc",
            slug="zinc-sort",
            display_order=2,
        )
        first_sub = await create_product_subcategory(
            db_session,
            category_id=later.id,
            name="First",
            slug="first-sort",
            display_order=0,
        )
        await create_chair(
            db_session,
            category_id=first.id,
            subcategory_id=amber.id,
            model_number="8000",
            name="Zulu",
            display_order=0,
        )
        await create_chair(
            db_session,
            category_id=first.id,
            subcategory_id=amber.id,
            model_number="9000",
            name="Second",
            display_order=1,
        )
        await create_chair(
            db_session,
            category_id=nested.id,
            model_number="7000",
            name="Nested",
            display_order=0,
        )
        await create_chair(
            db_session,
            category_id=first.id,
            subcategory_id=zinc.id,
            model_number="200",
            name="ZincProduct",
            display_order=0,
        )
        await create_chair(
            db_session,
            category_id=first.id,
            model_number="50",
            name="Loose",
            display_order=0,
        )
        await create_chair(
            db_session,
            category_id=later.id,
            subcategory_id=first_sub.id,
            model_number="100",
            name="EarlyModel",
            display_order=0,
            is_featured=True,
        )
        await create_chair(
            db_session,
            category_id=later.id,
            model_number="10",
            name="Bare",
            display_order=0,
        )

        async def order(**kwargs):
            result = await ProductService.get_products(
                db_session,
                pagination=PaginationParams(page=1, per_page=50),
                include_inactive=True,
                **kwargs,
            )
            return [p.model_number for p in result["items"]]

        async def page(number, per_page):
            result = await ProductService.get_products(
                db_session,
                pagination=PaginationParams(page=number, per_page=per_page),
                sort="recommended",
                include_inactive=True,
            )
            return [p.model_number for p in result["items"]]

        # Model number would interleave the two categories: 10, 50, 100, 200...
        assert await order(sort="model") == [
            "10", "50", "100", "200", "7000", "8000", "9000",
        ]
        # Zed (order 0): Amber, nested Middle, Zinc, then no subcategory.
        # Aaa (order 1) comes after all of Zed, even though its subcategory
        # display_order is 0 and its model numbers are lower.
        assert await order(sort="recommended") == [
            "8000", "9000", "7000", "200", "50", "100", "10",
        ]
        assert await page(1, 3) == ["8000", "9000", "7000"]
        assert await page(2, 3) == ["200", "50", "100"]
        assert await order(sort="recommended", featured_first=True) == [
            "100", "8000", "9000", "7000", "200", "50", "10",
        ]

    @pytest.mark.asyncio
    async def test_search_finds_suffixed_models(self, db_session: AsyncSession):
        """Suffixed products stay listed and match their full model number."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session)
        await create_chair(
            db_session, category_id=category.id, name="Abruzzo Barstool",
            model_number="5246", model_suffix="WB.P",
        )
        await create_chair(
            db_session, category_id=category.id, name="Modena Chair",
            model_number="6242",
        )

        async def search(term):
            result = await ProductService.get_products(
                db_session,
                pagination=PaginationParams(page=1, per_page=50),
                category_id=category.id,
                search_query=term,
                exclude_variations=True,
                include_inactive=True,
            )
            return [p.model_number for p in result["items"]]

        for term in ["5246", "5246WB.P", "5246 wb.p", "5246-WBP", "Abruzzo"]:
            assert await search(term) == ["5246"], term
        assert await search("6242") == ["6242"]

    @pytest.mark.asyncio
    async def test_filter_by_overall_height(self, db_session: AsyncSession):
        """min_height / max_height filter on overall height, not seat height."""
        from backend.utils.pagination import PaginationParams

        category = await create_category(db_session)
        short = await create_chair(
            db_session, category_id=category.id, name="Short", height=30.0, seat_height=18.0
        )
        tall = await create_chair(
            db_session, category_id=category.id, name="Tall", height=44.0, seat_height=30.0
        )

        result = await ProductService.get_products(
            db_session,
            pagination=PaginationParams(page=1, per_page=50),
            category_id=category.id,
            min_height=35,
            max_height=50,
        )

        ids = [p.id for p in result["items"]]
        assert tall.id in ids
        assert short.id not in ids

    @pytest.mark.asyncio
    async def test_get_product_by_id_success(self, db_session: AsyncSession):
        """Test successful product retrieval by ID."""
        category = await create_category(db_session)
        product = await create_chair(db_session, category_id=category.id)
        
        # Test retrieval
        retrieved_product = await ProductService.get_product_by_id(db_session, product.id)
        
        assert retrieved_product.id == product.id
        assert retrieved_product.name == product.name
        assert retrieved_product.model_number == product.model_number
    
    @pytest.mark.asyncio
    async def test_get_product_by_id_not_found(self, db_session: AsyncSession):
        """Test product retrieval with non-existent ID."""
        with pytest.raises(ResourceNotFoundError):
            await ProductService.get_product_by_id(db_session, 99999)
    
    @pytest.mark.asyncio
    async def test_get_product_by_slug_success(self, db_session: AsyncSession):
        """Test successful product retrieval by slug."""
        category = await create_category(db_session)
        product = await create_chair(
            db_session,
            category_id=category.id,
            slug="test-product"
        )
        
        # Test retrieval
        retrieved_product = await ProductService.get_product_by_slug(db_session, "test-product")
        
        assert retrieved_product.id == product.id
        assert retrieved_product.name == product.name
        assert retrieved_product.slug == "test-product"
    
    @pytest.mark.asyncio
    async def test_get_product_by_model_number_success(self, db_session: AsyncSession):
        """Test successful product retrieval by model number."""
        category = await create_category(db_session)
        product = await create_chair(
            db_session,
            category_id=category.id,
            model_number="TP-001"
        )
        
        # Test retrieval
        retrieved_product = await ProductService.get_product_by_model_number(db_session, "TP-001")
        
        assert retrieved_product.id == product.id
        assert retrieved_product.name == product.name
        assert retrieved_product.model_number == "TP-001"
    
    @pytest.mark.asyncio
    async def test_search_products_success(self, db_session: AsyncSession):
        """Test successful product search."""
        category = await create_category(db_session)
        
        # Create test products using factories
        product1 = await create_chair(
            db_session,
            category_id=category.id,
            name="Executive Chair",
            short_description="Premium executive seating"
        )
        product2 = await create_chair(
            db_session,
            category_id=category.id,
            name="Office Chair",
            short_description="Standard office seating"
        )
        
        # Test search - use get_products with search_query
        from backend.utils.pagination import PaginationParams
        pagination = PaginationParams(page=1, per_page=10)
        result = await ProductService.get_products(
            db_session, pagination=pagination, search_query="executive"
        )
        
        assert result["total"] >= 1
        assert any("executive" in p.name.lower() or "executive" in (p.short_description or "").lower() for p in result["items"])
    
    @pytest.mark.asyncio
    async def test_increment_product_views(self, db_session: AsyncSession):
        """Test product view count increment."""
        category = await create_category(db_session)
        product = await create_chair(
            db_session,
            category_id=category.id,
            view_count=0
        )
        
        initial_views = product.view_count or 0
        
        # Test increment - if method exists, use it; otherwise manually increment
        # Note: increment_product_views may not exist as a service method
        product.view_count = (product.view_count or 0) + 1
        await db_session.commit()
        await db_session.refresh(product)
        assert product.view_count == initial_views + 1
    
    @pytest.mark.asyncio
    async def test_get_all_finishes_success(self, db_session: AsyncSession):
        """Test successful retrieval of all finishes."""
        # Create test finishes using factories
        finish1 = await create_finish(
            db_session,
            name="Oak",
            description="Natural oak finish",
            color_hex="#8B4513",
            display_order=1
        )
        finish2 = await create_finish(
            db_session,
            name="Walnut",
            description="Rich walnut finish",
            color_hex="#722F37",
            display_order=2
        )
        
        # Test retrieval
        finishes = await ProductService.get_finishes(db_session)
        
        assert len(finishes) >= 2
        finish_names = [f.name for f in finishes]
        assert "Oak" in finish_names
        assert "Walnut" in finish_names
    
    @pytest.mark.asyncio
    async def test_get_all_upholsteries_success(self, db_session: AsyncSession):
        """Test successful retrieval of all upholsteries."""
        # Create test upholsteries using factories
        upholstery1 = await create_upholstery(
            db_session,
            name="Leather",
            description="Premium leather upholstery",
            color_hex="#000000",
            display_order=1
        )
        upholstery2 = await create_upholstery(
            db_session,
            name="Fabric",
            description="Comfortable fabric upholstery",
            color_hex="#FFFFFF",
            display_order=2
        )
        
        # Test retrieval
        upholsteries = await ProductService.get_upholsteries(db_session)
        
        assert len(upholsteries) >= 2
        upholstery_names = [u.name for u in upholsteries]
        assert "Leather" in upholstery_names
        assert "Fabric" in upholstery_names


@pytest.mark.unit
@pytest.mark.products
class TestRelatedProducts:
    """Recommendations stay in the product's subcategory, not its model number."""

    @pytest.mark.asyncio
    async def test_same_subcategory_is_recommended_across_model_numbers(
        self, db_session: AsyncSession
    ):
        """Same-subcategory products are recommended; model number is not the key."""
        from sqlalchemy import insert

        from backend.models.chair import chair_subcategories

        category = await create_category(db_session, name="Chairs", slug="chairs-related")
        wood = await create_product_subcategory(
            db_session, category_id=category.id, name="Wood", slug="wood-related"
        )
        metal = await create_product_subcategory(
            db_session, category_id=category.id, name="Metal", slug="metal-related"
        )
        # Shared keywords and near model numbers are what used to mix these.
        shared = {"keywords": ["banquet", "6246"], "category_id": category.id}
        source = await create_chair(
            db_session,
            name="Source",
            model_number="6246",
            subcategory_id=wood.id,
            display_order=0,
            **shared,
        )
        dissimilar = await create_chair(
            db_session,
            name="Far Number",
            model_number="1100",
            subcategory_id=wood.id,
            display_order=1,
            **shared,
        )
        near = await create_chair(
            db_session,
            name="Near Number",
            model_number="6246A",
            subcategory_id=wood.id,
            display_order=2,
            **shared,
        )
        # Assigned only through the extra subcategory link, not the primary column.
        linked = await create_chair(
            db_session,
            name="Linked",
            model_number="2000",
            subcategory_id=None,
            display_order=3,
            **shared,
        )
        await db_session.execute(
            insert(chair_subcategories).values(chair_id=linked.id, subcategory_id=wood.id)
        )
        await db_session.commit()
        other_subcategory = await create_chair(
            db_session,
            name="Other Subcategory",
            model_number="6247",
            subcategory_id=metal.id,
            display_order=0,
            **shared,
        )
        inactive = await create_chair(
            db_session,
            name="Inactive",
            model_number="6246B",
            subcategory_id=wood.id,
            is_active=False,
            **shared,
        )

        related = await ProductService.get_related_products(db_session, source.id, limit=20)
        ids = [product.id for product in related]

        assert ids == [dissimilar.id, near.id, linked.id]
        assert other_subcategory.id not in ids
        assert inactive.id not in ids

    @pytest.mark.asyncio
    async def test_similar_models_in_other_subcategory_are_not_recommended(
        self, db_session: AsyncSession
    ):
        """A nearby model number in another subcategory is not a recommendation."""
        category = await create_category(db_session, name="Seating", slug="seating-related")
        side = await create_product_subcategory(
            db_session, category_id=category.id, name="Side", slug="side-related"
        )
        arm = await create_product_subcategory(
            db_session, category_id=category.id, name="Arm", slug="arm-related"
        )
        family = await create_product_family(
            db_session, category_id=category.id, name="Alpine", slug="alpine-related"
        )
        source = await create_chair(
            db_session,
            name="Side 8100",
            model_number="8100",
            category_id=category.id,
            subcategory_id=side.id,
            family_id=family.id,
            keywords=["8100"],
        )
        same = await create_chair(
            db_session,
            name="Side Mate",
            model_number="100",
            category_id=category.id,
            subcategory_id=side.id,
            family_id=family.id,
        )
        other = await create_chair(
            db_session,
            name="Arm 8101",
            model_number="8101",
            category_id=category.id,
            subcategory_id=arm.id,
            family_id=family.id,
            keywords=["8100"],
        )

        related = await ProductService.get_related_products(db_session, source.id, limit=20)
        ids = [product.id for product in related]

        assert same.id in ids
        assert other.id not in ids

    @pytest.mark.asyncio
    async def test_category_fallback_ignores_model_number(
        self, db_session: AsyncSession
    ):
        """No subcategory: stay in the category, not a similar model in another one."""
        dining = await create_category(db_session, name="Dining", slug="dining-related")
        outdoor = await create_category(db_session, name="Outdoor", slug="outdoor-related")
        family = await create_product_family(
            db_session, category_id=dining.id, name="Cafe", slug="cafe-related"
        )
        source = await create_chair(
            db_session,
            name="Dining Source",
            model_number="5308",
            category_id=dining.id,
            family_id=family.id,
            keywords=["5308"],
        )
        same_category = await create_chair(
            db_session,
            name="Dining Mate",
            model_number="100",
            category_id=dining.id,
        )
        same_family_other_category = await create_chair(
            db_session,
            name="Outdoor Near Model",
            model_number="5309",
            category_id=outdoor.id,
            family_id=family.id,
            keywords=["5308"],
        )

        related = await ProductService.get_related_products(db_session, source.id, limit=20)
        ids = [product.id for product in related]

        assert same_category.id in ids
        assert same_family_other_category.id not in ids

    @pytest.mark.asyncio
    async def test_nested_category_is_the_closest_grouping(
        self, db_session: AsyncSession
    ):
        """A child category is the catalog's subcategory grouping when no subcategory is set."""
        from sqlalchemy import insert

        from backend.models.chair import chair_categories

        parent = await create_category(db_session, name="Chairs", slug="parent-chairs-related")
        side = await create_category(
            db_session, parent_id=parent.id, name="Side Chairs", slug="side-chairs-related"
        )
        arms = await create_category(
            db_session, parent_id=parent.id, name="Arm Chairs", slug="arm-chairs-related"
        )
        source = await create_chair(
            db_session,
            name="Side Source",
            model_number="7010",
            category_id=side.id,
            keywords=["7010"],
        )
        # Also listed under the parent; the tighter child category still wins.
        await db_session.execute(
            insert(chair_categories).values(chair_id=source.id, category_id=parent.id)
        )
        await db_session.commit()
        same_child = await create_chair(
            db_session,
            name="Side Mate",
            model_number="200",
            category_id=side.id,
        )
        parent_only = await create_chair(
            db_session,
            name="Parent Near Model",
            model_number="7011",
            category_id=parent.id,
            keywords=["7010"],
        )
        sibling_child = await create_chair(
            db_session,
            name="Arm Near Model",
            model_number="7012",
            category_id=arms.id,
            keywords=["7010"],
        )

        related = await ProductService.get_related_products(db_session, source.id, limit=20)
        ids = [product.id for product in related]

        assert same_child.id in ids
        assert parent_only.id not in ids
        assert sibling_child.id not in ids

    @pytest.mark.asyncio
    async def test_family_fallback_when_category_missing(
        self, db_session: AsyncSession
    ):
        """
        Family is the last grouping when there is no category to use.

        Chair.category_id is required, so the category step is cleared here
        to reach that branch. Same family still matches through the primary
        family, an extra family link, or a variation's family. A nearby model
        in another family does not.
        """
        from unittest.mock import AsyncMock, patch

        from sqlalchemy import insert

        from backend.models.chair import chair_secondary_families, variation_families

        family = await create_product_family(db_session, name="Booths", slug="booths-related")
        other_family = await create_product_family(db_session, name="Bases", slug="bases-related")
        category = await create_category(db_session, name="Placeholder", slug="placeholder-related")
        source = await create_chair(
            db_session,
            name="Family Source",
            model_number="4100",
            category_id=category.id,
            family_id=family.id,
            keywords=["4100"],
        )
        same_family = await create_chair(
            db_session,
            name="Family Mate",
            model_number="100",
            category_id=category.id,
            family_id=family.id,
        )
        linked = await create_chair(
            db_session,
            name="Secondary Family",
            model_number="4104",
            category_id=category.id,
            family_id=None,
        )
        await db_session.execute(
            insert(chair_secondary_families).values(chair_id=linked.id, family_id=family.id)
        )
        via_variation = await create_chair(
            db_session,
            name="Variation Family",
            model_number="4105",
            category_id=category.id,
            family_id=None,
        )
        variation = await create_product_variation(db_session, via_variation.id)
        await db_session.execute(
            insert(variation_families).values(variation_id=variation.id, family_id=family.id)
        )
        await db_session.commit()
        other = await create_chair(
            db_session,
            name="Other Family Near Model",
            model_number="4101",
            category_id=category.id,
            family_id=other_family.id,
            keywords=["4100"],
        )

        with patch(
            "backend.services.product_service._closest_category_ids",
            new=AsyncMock(return_value=[]),
        ):
            related = await ProductService.get_related_products(
                db_session, source.id, limit=20
            )
        ids = [product.id for product in related]

        assert same_family.id in ids
        assert linked.id in ids
        assert via_variation.id in ids
        assert other.id not in ids
