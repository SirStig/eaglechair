import { useState, useEffect, useRef, useMemo, lazy, Suspense } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { AnimatePresence, m } from 'framer-motion';
import Button from '../components/ui/Button';
import Tag from '../components/ui/Tag';
import LoadingSpinner from '../components/ui/LoadingSpinner';
import ProductCard from '../components/ui/ProductCard';
import ProductCarousel from '../components/ui/ProductCarousel';
import QuickViewModal from '../components/ui/QuickViewModal';
import VariationImageDisclaimer from '../components/ui/VariationImageDisclaimer';
import EditableWrapper from '../components/admin/EditableWrapper';
import AdminEditLink from '../components/admin/ui/AdminEditLink';
import { productAdminEdit } from '../components/admin/ui/adminEditUrl';
import SEOHead from '../components/SEOHead';
import { shareImageUrl } from '../config/site';
import { productSeo } from '../utils/seoSchema';
import { useCartStore } from '../store/cartStore';
import productService from '../services/productService';
import { barstoolCustomizeUrl } from '../services/barstoolService';
import { getProductImages, getProductGalleryImages, resolveImageUrl, resolveFileUrl, variationHasOwnImage, firstSharpVariantUrl, formatStockStatus, isInStock } from '../utils/apiHelpers';
import ResponsiveImage from '../components/ui/ResponsiveImage';
import SpecSymbols, { SpecIcon } from '../components/ui/SpecSymbols';
import CustomOptionsNote from '../components/ui/CustomOptionsNote';
import useSpecProfile from '../hooks/useSpecProfile';
import { useUrlState, useSetUrlParams } from '../hooks/useUrlState';
import { trackDownload, trackProductInteraction, trackProductView } from '../utils/analytics';
import { getSpecItems, getFeatureSymbol } from '../utils/specSymbols';

// Hero image column: full width below lg, half of the max-w-7xl container above.
const HERO_IMAGE_SIZES = '(min-width: 1280px) 600px, (min-width: 1024px) 50vw, 100vw';
// Variations listed before "Show all" on phones (plus the base model row).
const MOBILE_VARIATIONS_SHOWN = 3;
import OptionPicker from '../components/ui/OptionPicker';
import { optionsIfEnabled, sourcesFor, hasAnySources } from '../utils/productOptions';
import SupplierLinks from '../components/ui/SupplierLinks';
import { useToast } from '../contexts/ToastContext';
import logger from '../utils/logger';
import PdfPreviewButton from '../components/ui/PdfPreviewButton';

const CONTEXT = 'ProductDetailPage';

// Zoom lightbox (react-zoom-pan-pinch) is fetched the first time it's opened
const ImageLightboxModal = lazy(() => import('../components/ui/ImageLightboxModal'));

// Picked options live in the URL by id (or name for plain-string options)
const optionUrlKey = (opt) => (opt && typeof opt === 'object' ? (opt.id ?? opt.name) : opt);
const findOption = (options, raw) => {
  if (raw == null || !Array.isArray(options)) return null;
  return options.find((opt) => String(optionUrlKey(opt)) === raw) || null;
};

const ProductDetailPage = () => {
  const { id, productSlug } = useParams();
  const navigate = useNavigate();
  const { addItem } = useCartStore();
  const customizeRef = useRef(null);
  const toast = useToast();
  // Always use light theme on product pages
  const isLightTheme = true;

  // Determine product identifier - priority: productSlug > id
  const productId = productSlug || id;

  const [product, setProduct] = useState(null);
  const [relatedProducts, setRelatedProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  // Picked variation / options / hero photo are in the URL so a rep can link a configuration
  const [selectedImage, setSelectedImage] = useUrlState('image', 0);
  const [customizeImageIndex, setCustomizeImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [finishParam] = useUrlState('finish', null);
  const [colorParam] = useUrlState('color', null);
  const [upholsteryParam, setUpholsteryParam] = useUrlState('upholstery', null);
  const [laminateParam, setLaminateParam] = useUrlState('laminate', null);
  const setParams = useSetUrlParams();
  const [showSuccessMessage, setShowSuccessMessage] = useState(false);
  const [variations, setVariations] = useState([]);
  const [variationId] = useUrlState('variation', null, { type: 'number' });
  const selectedVariation = useMemo(
    () => (variationId == null ? null : variations.find((v) => v.id === variationId) || null),
    [variations, variationId]
  );
  const customizations = product?.customizations;
  const selectedFinish = useMemo(
    () => findOption(customizations?.finishes, finishParam) || findOption(customizations?.colors, colorParam),
    [customizations, finishParam, colorParam]
  );
  const selectedUpholstery = useMemo(() => findOption(customizations?.fabrics, upholsteryParam), [customizations, upholsteryParam]);
  const selectedLaminate = useMemo(() => findOption(customizations?.laminates, laminateParam), [customizations, laminateParam]);
  // Finish and color share one selection slot
  const setSelectedFinish = (opt) => setParams({ finish: opt ? optionUrlKey(opt) : null, color: null });
  const setSelectedColor = (opt) => setParams({ color: opt ? optionUrlKey(opt) : null, finish: null });
  const setSelectedUpholstery = (opt) => setUpholsteryParam(opt ? optionUrlKey(opt) : null);
  const setSelectedLaminate = (opt) => setLaminateParam(opt ? optionUrlKey(opt) : null);
  const setSelectedVariation = (v) => setParams({ variation: v ? v.id : null, image: null });
  // Analytics: options picked on this page (user clicks only, not defaults)
  const trackOption = (kind, label) => trackProductInteraction(product?.id, kind, label);
  const variationLabel = (v) => (v ? v.name || v.sku || [v.finish?.name, v.upholstery?.name].filter(Boolean).join(' / ') || `Variation ${v.id}` : 'Base model');
  const photosBrowsedRef = useRef(null);
  const trackPhotoBrowse = () => {
    if (photosBrowsedRef.current === product?.id) return;
    photosBrowsedRef.current = product?.id;
    trackOption('image', 'Browsed photos');
  };
  const [loadingVariations, setLoadingVariations] = useState(false);
  const [familyProducts, setFamilyProducts] = useState([]);
  const [currentFamily, setCurrentFamily] = useState(null);
  const [quickViewProduct, setQuickViewProduct] = useState(null);
  const [customNotes, setCustomNotes] = useState('');
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [featuresExpanded, setFeaturesExpanded] = useState(false);
  // Mobile only: long variation lists start collapsed (desktop scrolls them in a box).
  const [variationsExpanded, setVariationsExpanded] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxImages, setLightboxImages] = useState([]);
  const [lightboxInitialIndex, setLightboxInitialIndex] = useState(0);
  const specProfile = useSpecProfile(product);

  useEffect(() => {
    loadProduct();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  // Dynamic "More from this Family": driven by selectedVariation's families, fallback to product.family_id
  useEffect(() => {
    if (!product) return;

    // Determine which family to show
    const varFamily = selectedVariation?.families?.[0] || variations[0]?.families?.[0] || null;
    const familyToUse = varFamily || (product.family_id ? product.family : null);

    if (!familyToUse) {
      setFamilyProducts([]);
      setCurrentFamily(null);
      return;
    }

    setCurrentFamily(familyToUse);

    productService.getFamilyMembers(familyToUse.id)
      .then(members => {
        const filtered = (members || []).filter(m => m.product_id !== product.id).slice(0, 20);
        setFamilyProducts(filtered);
      })
      .catch(err => logger.error(CONTEXT, 'Failed to load family members', err));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVariation, variations, product]);

  useEffect(() => {
    setCustomizeImageIndex(0);
    setFeaturesExpanded(false);
    setVariationsExpanded(false);
  }, [productId]);

  const images = useMemo(() => {
    if (!product) return [];
    if (selectedVariation && selectedVariation.images) {
      let imagesArray = selectedVariation.images;
      if (typeof imagesArray === 'string') {
        try {
          imagesArray = JSON.parse(imagesArray);
        } catch (e) {
          imagesArray = [];
        }
      }
      if (Array.isArray(imagesArray) && imagesArray.length > 0) {
        return imagesArray.map(img => {
          if (typeof img === 'string') return resolveImageUrl(img);
          return resolveImageUrl(img.url || img);
        });
      }
    }
    if (selectedVariation && selectedVariation.primary_image_url) {
      return [resolveImageUrl(selectedVariation.primary_image_url)];
    }
    return getProductImages(product);
  }, [product, selectedVariation]);

  const isShowingBaseImageForVariation = selectedVariation && !variationHasOwnImage(selectedVariation);

  const heroImageCount = product ? 1 + (product.hover_images?.length || 0) : 0;
  const carouselImages = images.length > 0 ? images.slice(0, Math.max(1, Math.min(heroImageCount, images.length))) : [];
  const galleryOnlyImages = useMemo(() => (product ? getProductGalleryImages(product) : []), [product]);
  const [gallerySelectedIndex, setGallerySelectedIndex] = useState(0);
  const galleryIntervalRef = useRef(null);

  useEffect(() => {
    setGallerySelectedIndex(0);
  }, [productId]);

  useEffect(() => {
    if (galleryOnlyImages.length <= 1) return;
    galleryIntervalRef.current = setInterval(() => {
      setGallerySelectedIndex(prev => (prev + 1) % galleryOnlyImages.length);
    }, 5000);
    return () => {
      if (galleryIntervalRef.current) clearInterval(galleryIntervalRef.current);
    };
  }, [galleryOnlyImages.length]);

  // Preload first product image when product or variation changes.
  // The smallest sharp rung only — ResponsiveImage climbs the rest. A srcset
  // preload would make the browser fetch the largest candidate immediately.
  useEffect(() => {
    if (product && images && images.length > 0) {
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'image';
      link.href = firstSharpVariantUrl(images[0]) || images[0];
      link.setAttribute('fetchpriority', 'high');
      document.head.appendChild(link);

      return () => {
        // Cleanup: remove preload link when component unmounts or product changes
        if (document.head.contains(link)) {
          document.head.removeChild(link);
        }
      };
    }
  }, [product, images]);


  // SEO: same title/description/JSON-LD as the prerendered shell (utils/seoSchema.js)
  const seo = useMemo(
    () => (product ? productSeo(product, images || [], currentFamily) : null),
    [product, images, currentFamily]
  );

  const loadProduct = async () => {
    setLoading(true);

    try {
      logger.info(CONTEXT, `Loading product with ID/slug: ${productId}`);

      // Use productService which handles both demo and real API modes
      // URL segment is a slug (possibly all digits) or a legacy numeric id
      const response = await productService.getProductById(productId, { preferSlug: true });

      logger.debug(CONTEXT, 'Product service response:', response);

      if (response && response.data) {
        setProduct(response.data);
        setRelatedProducts(response.related || []);
        trackProductView(response.data);

        logger.info(CONTEXT, `Successfully loaded product: ${response.data.name}`);

        // Options start unselected unless the link carries them (?finish=, ?variation=, ...)
        // Fetch variations
        if (response.data.id) {
          setLoadingVariations(true);
          logger.info(CONTEXT, `Fetching variations for product ID: ${response.data.id}`);
          productService.getProductVariations(response.data.id)
            .then((vars) => {
              logger.info(CONTEXT, `Loaded ${vars?.length || 0} variations`, vars);
              setVariations(vars || []);
            })
            .catch((error) => {
              logger.error(CONTEXT, 'Failed to load variations', error);
              setVariations([]);
            })
            .finally(() => {
              setLoadingVariations(false);
            });
        } else {
          logger.warn(CONTEXT, 'Product has no ID, cannot fetch variations');
        }
      } else {
        // Falls through to the "Product Not Found" screen; redirecting to the
        // catalog made a bad link look like the page just reloaded
        logger.warn(CONTEXT, `Product not found: ${productId}`, response);
        setProduct(null);
      }
    } catch (error) {
      logger.error(CONTEXT, `Error loading product ${productId}:`, error);
      // A 404 shows the "Product Not Found" screen below
      if (error.status === 404 || error.message?.includes('not found')) {
        setProduct(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAddToCart = () => {
    const customizations = {
      finish: selectedFinish,
      upholstery: optionsIfEnabled(product, selectedVariation, 'upholstery', selectedUpholstery) ?? null,
      laminate: selectedLaminate && optionsIfEnabled(product, selectedVariation, 'laminates', true) ? { id: selectedLaminate.id, name: selectedLaminate.name, brand: selectedLaminate.brand } : null,
      variation: selectedVariation,
      custom_notes: customNotes?.trim() || null,
    };
    addItem(product, quantity, customizations);
    setCustomNotes('');
    setShowSuccessMessage(true);
    setTimeout(() => setShowSuccessMessage(false), 3000);
    logger.info(CONTEXT, `Added to cart: ${product.name} x${quantity}${selectedVariation ? ` (variation: ${selectedVariation.sku})` : ''}`);
  };

  const changeBaseUrl = product?.can_customize_base
    ? barstoolCustomizeUrl(product, {
      variationId: selectedVariation?.id,
      finishId: finishParam,
      colorId: colorParam,
      upholsteryId: upholsteryParam,
    })
    : null;

  const scrollToCustomize = () => {
    customizeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleShare = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: product.name,
          text: product.description,
          url: url,
        });
      } catch (error) {
        logger.debug(CONTEXT, 'Share cancelled or failed', error);
      }
    } else {
      // Fallback: copy to clipboard
      navigator.clipboard.writeText(url);
      toast.success('Link copied to clipboard!');
    }
  };

  const handleDownloadImage = (imageUrl) => {
    const url = imageUrl || images[selectedImage] || product.primary_image_url || product.image;
    const link = document.createElement('a');
    link.href = url;
    link.download = `${product.slug || product.name}.jpg`;
    link.click();
    trackDownload({ url, label: `${product.name} image`, type: 'image', productId: product.id });
  };

  const handleQuickView = (p) => setQuickViewProduct(p);

  const openLightbox = (imageList, initialIdx = 0) => {
    if (!imageList?.length) return;
    setLightboxImages(imageList);
    setLightboxInitialIndex(initialIdx);
    setLightboxOpen(true);
  };

  // Product update handler
  const handleUpdateProduct = async (updates) => {
    try {
      logger.info(CONTEXT, `Updating product ${product.id}`);
      // Admin-only write API; loaded on demand so public visitors never download it
      const { updateProduct } = await import('../services/cmsAdminService');
      await updateProduct(product.id, updates);
      // Reload product
      loadProduct();
      logger.info(CONTEXT, 'Product updated successfully');
    } catch (error) {
      logger.error(CONTEXT, 'Failed to update product', error);
      throw error;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-cream-50 to-cream-100">
        <LoadingSpinner size="large" />
      </div>
    );
  }

  if (!product) {
    return (
      <div className={`min-h-screen flex items-center justify-center  ${'bg-gradient-to-br from-cream-50 to-cream-100'
        }`}>
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-4 text-slate-800">Product Not Found</h2>
          <Button onClick={() => navigate('/products')}>Back to Products</Button>
        </div>
      </div>
    );
  }



  return (
    <div className={`min-h-screen  ${'bg-gradient-to-br from-cream-50 to-cream-100'
      }`}>
      {seo && (
        <SEOHead
          title={seo.title}
          description={seo.description}
          image={shareImageUrl('product', product.slug)}
          imageAlt={seo.imageAlt}
          url={seo.path}
          type="product"
          structuredData={seo.structuredData}
        />
      )}
      {/* Success Message */}
      <AnimatePresence>
        {showSuccessMessage && (
          <m.div
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="fixed top-20 right-4 z-50 bg-green-600 text-white px-6 py-3 rounded-lg shadow-lg"
          >
            Added to cart successfully!
          </m.div>
        )}
      </AnimatePresence>

      {/* Hero Section */}
      <section className={`border-b  ${'bg-cream-50/50 border-cream-200'
        }`}>
        <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-12 py-8 sm:py-12">
          {/* Breadcrumb */}
          <div className="mb-4 sm:mb-6 text-xs sm:text-sm text-slate-600">
            <Link to="/" className="hover:text-primary-500">Home</Link>
            {' '}/{' '}
            <Link to="/products" className="hover:text-primary-500">Products</Link>
            {product.category && (
              <>
                {' '}/{' '}
                <Link
                  to={typeof product.category === 'object' && product.category.slug
                    ? `/products/category/${product.category.parent_slug || product.category.slug}`
                    : '/products'
                  }
                  className="hover:text-primary-500"
                >
                  {typeof product.category === 'object' ? product.category.name : product.category}
                </Link>
              </>
            )}
            {' '}/{' '}
            <span className={isLightTheme ? 'text-slate-800' : 'text-slate-800'}>{product.name}</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8 lg:gap-12">
            {/* Hero image (primary + hover only) */}
            <div className="flex items-center justify-center min-w-0">
              <div className="relative w-full min-w-[200px] min-h-[480px]">
                {isShowingBaseImageForVariation && <VariationImageDisclaimer />}
                <button
                  type="button"
                  onClick={() => openLightbox(carouselImages, selectedImage)}
                  className="bg-white rounded-xl overflow-hidden border border-cream-200 w-full min-h-[480px] p-4 sm:p-6 flex items-center justify-center cursor-zoom-in hover:opacity-95 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
                >
                  {/* w-full (not w-auto): with srcset the intrinsic size depends on the
                      chosen candidate, so size the box by CSS and let object-contain fit it. */}
                  <ResponsiveImage
                    src={carouselImages[Math.min(selectedImage, carouselImages.length - 1)] || carouselImages[0] || images[0]}
                    sizes={HERO_IMAGE_SIZES}
                    alt={product.name}
                    className="max-w-full max-h-[620px] w-full h-auto object-contain"
                    style={{ mixBlendMode: 'multiply' }}
                    onError={(e) => { e.target.onerror = null; e.target.src = '/placeholder.svg'; }}
                    priority={selectedImage === 0}
                    fetchpriority={selectedImage === 0 ? "high" : "low"}
                  />
                </button>

                {carouselImages.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        trackPhotoBrowse();
                        setSelectedImage(selectedImage === 0 ? carouselImages.length - 1 : selectedImage - 1);
                      }}
                      className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center bg-cream-50/80 hover:bg-cream-50 border border-cream-300 rounded-full transition-colors min-w-[44px] min-h-[44px] z-10"
                    >
                      <svg className="w-5 h-5 sm:w-6 sm:h-6 text-slate-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        trackPhotoBrowse();
                        setSelectedImage(selectedImage === carouselImages.length - 1 ? 0 : selectedImage + 1);
                      }}
                      className="absolute right-2 sm:right-3 top-1/2 -translate-y-1/2 w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center bg-cream-50/80 hover:bg-cream-50 border border-cream-300 rounded-full transition-colors min-w-[44px] min-h-[44px] z-10"
                    >
                      <svg className="w-5 h-5 sm:w-6 sm:h-6 text-slate-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 bg-cream-50/80 border border-cream-300 rounded-full text-sm text-slate-800">
                      {Math.min(selectedImage, carouselImages.length - 1) + 1} / {carouselImages.length}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Product Info */}
            <div>
              {/* Tags */}
              <div className="flex flex-wrap gap-2 mb-4">
                {product.isNew && <Tag variant="new">New</Tag>}
                {product.featured && <Tag variant="featured">Featured</Tag>}
                {product.is_outdoor_suitable && <Tag variant="default">Outdoor</Tag>}
                {product.stock_status && (
                  <Tag variant={isInStock(product) ? 'new' : 'limited'}>
                    {formatStockStatus(product.stock_status)}
                  </Tag>
                )}
                {product.ada_compliant && <Tag variant="commercial">ADA Compliant</Tag>}
                {product.tags?.map((tag) => (
                  <Tag key={tag} variant="commercial">{tag}</Tag>
                ))}
              </div>

              {/* Title */}
              <EditableWrapper
                id={`product-title-${product.id}`}
                type="text"
                data={{ name: product.name }}
                onSave={handleUpdateProduct}
                label="Product Name"
              >
                <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-slate-800 mb-3">{product.name}</h1>
              </EditableWrapper>
              <AdminEditLink to={productAdminEdit(product)?.href} label="Edit Product" className="mb-4" />

              {/* Model Number */}
              {product.model_number && (
                <EditableWrapper
                  id={`product-model-${product.id}`}
                  type="text"
                  data={{ model_number: product.model_number }}
                  onSave={handleUpdateProduct}
                  label="Model Number"
                >
                  <p className="text-lg text-slate-600 mb-6">Model: {product.model_number}</p>
                </EditableWrapper>
              )}

              {/* Description - full description only; hidden when empty */}
              {(product.full_description || product.description) && (
                <EditableWrapper
                  id={`product-description-${product.id}`}
                  type="textarea"
                  data={{
                    short_description: product.short_description,
                    full_description: product.full_description,
                    description: product.description
                  }}
                  onSave={handleUpdateProduct}
                  label="Product Description"
                >
                  <div className="text-slate-700 leading-relaxed mb-6 lg:max-h-[13rem] lg:overflow-y-auto lg:pr-1">
                    <p className="text-base">{product.full_description || product.description}</p>
                  </div>
                </EditableWrapper>
              )}

              <CustomOptionsNote className="mb-4" />

              {/* Customize Now Button */}
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button
                  variant="primary"
                  className="w-full text-base py-3 px-6"
                  onClick={scrollToCustomize}
                >
                  Customize Now
                </Button>
                {changeBaseUrl && (
                  <Link to={changeBaseUrl} className="w-full">
                    <Button variant="outline" className="w-full text-base py-3 px-6">
                      Change the base
                    </Button>
                  </Link>
                )}
              </div>

              {variations.length > 0 && (
                <div className="mt-6">
                  <p className="text-sm font-medium text-slate-700 mb-3">Variations</p>
                  {isShowingBaseImageForVariation && (
                    <p className="text-xs text-slate-500 mb-2">Image does not represent the selected variation; base model shown.</p>
                  )}
                  <div className="lg:max-h-64 lg:overflow-y-auto space-y-2 border border-cream-200 rounded-lg bg-cream-50/50 p-2">
                    <button
                      type="button"
                      onClick={() => {
                        trackOption('variation', 'Base model');
                        setSelectedVariation(null);
                      }}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors border-2 ${selectedVariation === null ? 'border-primary-500 bg-primary-50/50' : 'border-transparent bg-white hover:bg-cream-100 hover:border-cream-300'}`}
                    >
                      <div className="w-10 h-14 flex-shrink-0 rounded-md overflow-hidden bg-cream-200">
                        <ResponsiveImage src={resolveImageUrl(product?.primary_image_url || product?.image) || '/og-image.jpg'} sizes="48px" alt="" className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-slate-800 block truncate">
                          {[product?.model_number, product?.model_suffix].filter(Boolean).join(' ') || 'Base'}
                        </span>
                        <span className="text-xs text-slate-500 block">Base Model</span>
                      </div>
                      {selectedVariation === null && (
                        <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary-500 flex items-center justify-center" aria-hidden>
                          <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        </span>
                      )}
                    </button>
                    {variations.map((variation, index) => {
                      const isSelected = selectedVariation?.id === variation.id;
                      const collapsed = !variationsExpanded && index >= MOBILE_VARIATIONS_SHOWN && !isSelected;
                      const thumbUrl = variation.primary_image_url
                        ? resolveImageUrl(variation.primary_image_url)
                        : (variation.images?.[0] ? (typeof variation.images[0] === 'string' ? resolveImageUrl(variation.images[0]) : resolveImageUrl(variation.images[0]?.url || variation.images[0])) : null) || resolveImageUrl(product?.primary_image_url || product?.image) || '/og-image.jpg';
                      const details = [variation.finish?.name, variation.upholstery?.name, variation.color?.name].filter(Boolean);
                      return (
                        <button
                          key={variation.id}
                          type="button"
                          onClick={() => {
                            trackOption('variation', variationLabel(variation));
                            setSelectedVariation(variation);
                          }}
                          className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors border-2 ${isSelected ? 'border-primary-500 bg-primary-50/50' : 'border-transparent bg-white hover:bg-cream-100 hover:border-cream-300'} ${collapsed ? 'max-lg:hidden' : ''}`}
                        >
                          <div className="w-10 h-14 flex-shrink-0 rounded-md overflow-hidden bg-cream-200 relative">
                            <ResponsiveImage src={thumbUrl} sizes="48px" alt="" className="w-full h-full object-cover" />
                            {!variationHasOwnImage(variation) && <VariationImageDisclaimer compact />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="font-medium text-slate-800 block truncate">{variation.name || variation.sku || `#${variation.id}`}</span>
                            <span className="text-xs text-slate-500 truncate block">{variation.sku}{details.length > 0 ? ` · ${details.join(' / ')}` : ''}</span>
                          </div>
                          {isSelected && (
                            <span className="flex-shrink-0 w-6 h-6 rounded-full bg-primary-500 flex items-center justify-center" aria-hidden>
                              <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                              </svg>
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {variations.length > MOBILE_VARIATIONS_SHOWN && (
                      <button
                        type="button"
                        onClick={() => setVariationsExpanded((v) => !v)}
                        className="lg:hidden w-full py-2.5 text-sm font-medium text-primary-600 hover:text-primary-700"
                      >
                        {variationsExpanded ? 'Show fewer' : `Show all ${variations.length + 1} variations`}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Features | Weight & Dimensions | Certifications - single clean row */}
      <section className="bg-white border-b border-cream-200">
        <div className="container mx-auto px-4 py-12 sm:py-16 max-w-7xl">
          <div className="max-w-5xl mx-auto">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-12 text-left">
              {/* Features */}
              <div>
                <h3 className="text-lg font-bold text-slate-800 mb-5">Features</h3>
                {product.features && product.features.length > 0 ? (
                  <>
                    <ul className="space-y-3.5 text-slate-700 text-[15px] leading-relaxed">
                      {(featuresExpanded ? product.features : product.features.slice(0, 5)).map((feature, idx) => (
                        <li key={idx} className="group flex items-start gap-2">
                          {getFeatureSymbol(feature) ? (
                            <SpecIcon name={getFeatureSymbol(feature)} className="w-5 h-5 mt-0.5 flex-shrink-0" />
                          ) : (
                            <span className="w-5 flex-shrink-0 text-center text-slate-400">–</span>
                          )}
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                    {product.features.length > 5 && (
                      <button
                        type="button"
                        onClick={() => setFeaturesExpanded((v) => !v)}
                        className="mt-3 text-sm font-medium text-primary-600 hover:text-primary-700"
                      >
                        {featuresExpanded ? 'Show less' : `Show ${product.features.length - 5} more`}
                      </button>
                    )}
                  </>
                ) : (
                  <p className="text-slate-500 text-[15px]">—</p>
                )}
              </div>

              {/* Weight & Dimensions */}
              <div>
                <h3 className="text-lg font-bold text-slate-800 mb-5">Weight & Dimensions</h3>
                {(() => {
                  const specItems = getSpecItems(product, selectedVariation, specProfile);
                  return specItems.length > 0
                    ? <SpecSymbols items={specItems} />
                    : <p className="text-slate-500 text-[15px]">—</p>;
                })()}
              </div>

              {/* Certifications (the empty placeholder only keeps the desktop
                  columns aligned, so it's dropped once they stack on mobile) */}
              <div>
                {(() => {
                  const hasCerts = product.flame_certifications?.length > 0
                    || product.green_certifications?.length > 0
                    || product.ada_compliant;
                  return (
                    <h3 className={`text-lg font-bold text-slate-800 mb-5 ${hasCerts ? '' : 'hidden md:block'}`}>Certifications</h3>
                  );
                })()}
                <div className="space-y-3.5 text-slate-700 text-[15px] leading-relaxed">
                  {product.flame_certifications && product.flame_certifications.length > 0 && (
                    <p>{product.flame_certifications.join(', ')}</p>
                  )}
                  {product.green_certifications && product.green_certifications.length > 0 && (
                    <p>{product.green_certifications.join(', ')}</p>
                  )}
                  {product.ada_compliant && <p>ADA Compliant</p>}
                  {(!product.flame_certifications || product.flame_certifications.length === 0) &&
                    (!product.green_certifications || product.green_certifications.length === 0) &&
                    !product.ada_compliant && (
                      <p className="text-slate-500 hidden md:block">—</p>
                    )}
                </div>
                {(product.spec_sheet_url || product.dimensional_drawing_url || product.cad_file_url) && (
                  <div className="mt-5 pt-4 border-t border-cream-200">
                    <p className="text-slate-500 text-sm mb-2">Resources</p>
                    <div className="flex flex-col gap-2 text-[15px]">
                      {product.spec_sheet_url && (
                        <span className="flex flex-wrap items-center gap-x-3">
                          <a
                            href={resolveFileUrl(product.spec_sheet_url)}
                            download
                            data-track-label={`${product.name} – Spec Sheet`}
                            data-track-type="spec_sheet"
                            data-track-product={product.id}
                            className="text-slate-700 hover:text-slate-900 underline">
                            Spec Sheet
                          </a>
                          <PdfPreviewButton variant="link" url={product.spec_sheet_url} title={`${product.name} spec sheet`} />
                        </span>
                      )}
                      {product.dimensional_drawing_url && (
                        <span className="flex flex-wrap items-center gap-x-3">
                          <a
                            href={resolveFileUrl(product.dimensional_drawing_url)}
                            download
                            data-track-label={`${product.name} – Line Drawing`}
                            data-track-type="line_drawing"
                            data-track-product={product.id}
                            className="text-slate-700 hover:text-slate-900 underline">
                            Line Drawing
                          </a>
                          <PdfPreviewButton variant="link" url={product.dimensional_drawing_url} title={`${product.name} line drawing`} />
                        </span>
                      )}
                      {product.cad_file_url && (
                        <a
                          href={resolveFileUrl(product.cad_file_url)}
                          download
                          data-track-label={`${product.name} – CAD File`}
                          data-track-type="cad"
                          data-track-product={product.id}
                          className="text-slate-700 hover:text-slate-900 underline">
                          CAD File
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Gallery - only gallery images (not primary/hover/thumbnail); 16:9; large left, strip right; auto-rotate 5s */}
      {galleryOnlyImages.length > 0 && (
        <section className="bg-white border-b border-cream-200">
          <div className="container mx-auto px-4 py-16 max-w-7xl">
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-800 mb-6 sm:mb-8 text-center">Gallery</h2>
            <div className="flex flex-col lg:flex-row gap-4 lg:gap-6 max-w-6xl mx-auto">
              <div className="flex-1 min-w-0 relative aspect-video overflow-hidden rounded-lg">
                {isShowingBaseImageForVariation && <VariationImageDisclaimer />}
                <button
                  type="button"
                  onClick={() => openLightbox(galleryOnlyImages, gallerySelectedIndex)}
                  className="absolute inset-0 w-full h-full cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
                >
                  <ResponsiveImage
                    src={galleryOnlyImages[gallerySelectedIndex]}
                    sizes="(min-width: 1280px) 900px, (min-width: 1024px) calc(100vw - 300px), 100vw"
                    alt={`${product.name} gallery ${gallerySelectedIndex + 1}`}
                    className="w-full h-full object-cover block"
                  />
                </button>
              </div>
              <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto lg:overflow-x-visible max-h-none lg:max-h-[360px] pb-2 lg:pb-0 flex-shrink-0 lg:w-48 xl:w-56">
                {galleryOnlyImages.map((url, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setGallerySelectedIndex(idx)}
                    className={`flex-shrink-0 aspect-video overflow-hidden block w-32 sm:w-40 lg:w-full text-left focus:outline-none rounded ${idx === gallerySelectedIndex ? 'opacity-100' : 'opacity-70 hover:opacity-100'}`}
                  >
                    <ResponsiveImage
                      src={url}
                      sizes="(min-width: 1280px) 224px, (min-width: 1024px) 192px, (min-width: 640px) 160px, 128px"
                      alt=""
                      className="w-full h-full object-cover block"
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Customize & Quote Section */}
      <section ref={customizeRef} className="bg-cream-50 border-b border-cream-200 scroll-mt-20">
        <div className="container mx-auto px-4 py-12 sm:py-16 max-w-7xl">
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-800 mb-6 sm:mb-8">Customize & Request Quote</h2>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12">
            {/* 3D Model Placeholder / Product Image (primary + hover only) */}
            <div className="flex items-center justify-center min-w-0">
              <div className="relative w-full min-w-[200px] min-h-[280px]">
                {isShowingBaseImageForVariation && <VariationImageDisclaimer />}
                <button
                  type="button"
                  onClick={() => openLightbox(carouselImages, customizeImageIndex)}
                  className="bg-white rounded-xl overflow-hidden border border-cream-200 w-full min-h-[280px] p-4 sm:p-6 flex flex-col items-center justify-center cursor-zoom-in hover:opacity-95 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
                >
                  {/* Below the fold: lazy, no high priority. w-full for srcset (see hero). */}
                  <ResponsiveImage
                    src={carouselImages[customizeImageIndex] || carouselImages[0]}
                    sizes={HERO_IMAGE_SIZES}
                    alt={product.name}
                    className="max-w-full max-h-[420px] w-full h-auto object-contain"
                    style={{ mixBlendMode: 'multiply' }}
                  />

                  {/* 3D Coming Soon Badge: overlays the image on desktop, sits
                      below it on mobile where it would cover the chair */}
                  <div className="mt-4 w-full lg:mt-0 lg:w-auto lg:absolute lg:bottom-12 lg:left-4 lg:right-4 bg-cream-50/90 backdrop-blur-sm border border-primary-500 rounded-lg p-3 text-center pointer-events-none">
                    <p className="text-primary-400 font-semibold text-sm">3D Customization Coming Soon</p>
                    <p className="text-slate-600 text-xs mt-1">Interactive 3D model viewer in development</p>
                  </div>
                </button>

                {carouselImages.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setCustomizeImageIndex(customizeImageIndex === 0 ? carouselImages.length - 1 : customizeImageIndex - 1)}
                      aria-label="Previous image"
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center bg-cream-50/80 hover:bg-cream-50 border border-cream-300 rounded-full transition-colors"
                    >
                      <svg className="w-6 h-6 text-slate-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomizeImageIndex(customizeImageIndex === carouselImages.length - 1 ? 0 : customizeImageIndex + 1)}
                      aria-label="Next image"
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center bg-cream-50/80 hover:bg-cream-50 border border-cream-300 rounded-full transition-colors"
                    >
                      <svg className="w-6 h-6 text-slate-800" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 bg-cream-50/80 border border-cream-300 rounded-full text-sm text-slate-800">
                      {customizeImageIndex + 1} / {carouselImages.length}
                    </div>
                  </>
                )}

                <div className="flex items-center justify-center gap-6 text-sm mt-3">
                  <button
                    type="button"
                    onClick={() => handleDownloadImage(carouselImages[customizeImageIndex] || carouselImages[0])}
                    className="text-primary-500 hover:text-primary-400 underline transition-colors flex items-center gap-1.5"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Download Image
                  </button>
                  <button
                    onClick={handleShare}
                    className="text-primary-500 hover:text-primary-400 underline transition-colors flex items-center gap-1.5"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                    </svg>
                    Share Product
                  </button>
                </div>
              </div>
            </div>

            {/* Customization Options */}
            <div>
              {/* Variations Selection */}
              {variations.length > 0 && (
                <div className="mb-6">
                  <label className="block text-sm font-medium text-slate-700 mb-3">
                    Product Variations {loadingVariations && <span className="text-xs text-slate-400">(Loading...)</span>}
                  </label>
                  <select
                    value={selectedVariation === null ? 'base' : (selectedVariation?.id ?? '')}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'base' || val === '') {
                        setSelectedVariation(null);
                      } else {
                        const variation = variations.find(v => v.id === parseInt(val, 10));
                        setSelectedVariation(variation || null);
                        if (variation) trackOption('variation', variationLabel(variation));
                      }
                    }}
                    className="w-full px-4 py-3 text-base border-2 border-cream-300 bg-white text-slate-800 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    disabled={loadingVariations}
                  >
                    <option value="base">
                      {[product?.model_number, product?.model_suffix].filter(Boolean).join(' ') || 'Base Model'}
                      {product?.model_number || product?.model_suffix ? ' — Base Model' : ''}
                    </option>
                    {variations.map((variation) => {
                      const details = [variation.finish?.name, variation.upholstery?.name, variation.color?.name].filter(Boolean);
                      let label = variation.name
                        ? `${variation.name} — ${variation.sku}`
                        : variation.sku || `Variation #${variation.id}`;
                      if (details.length > 0) label += ` (${details.join(' / ')})`;
                      return (
                        <option key={variation.id} value={variation.id}>
                          {label}
                        </option>
                      );
                    })}
                  </select>
                  {isShowingBaseImageForVariation && (
                    <p className="mt-2 text-xs text-slate-500">Image does not represent the selected variation; base model shown.</p>
                  )}
                  {(selectedVariation === null || selectedVariation) && (
                    <div className="mt-4 p-4 bg-cream-50 rounded-lg border border-cream-200 space-y-3">
                      <div className="text-sm text-slate-700 space-y-2">
                        {selectedVariation === null ? (
                          <>
                            {(product?.model_number || product?.model_suffix) && (
                              <div>
                                <span className="font-semibold">Model:</span>{' '}
                                {[product.model_number, product.model_suffix].filter(Boolean).join(' ')}
                                <span className="text-slate-500 font-normal block mt-0.5">Base Model</span>
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            {selectedVariation.sku && (
                              <div>
                                <span className="font-semibold">Model/SKU:</span> {selectedVariation.sku}
                              </div>
                            )}
                            {(selectedVariation.finish || selectedVariation.upholstery || selectedVariation.color) && (
                              <div>
                                <span className="font-semibold">Specifications:</span>
                                <ul className="list-disc list-inside ml-2 mt-1 space-y-1">
                                  {selectedVariation.finish?.name && (
                                    <li>Finish: {selectedVariation.finish.name}</li>
                                  )}
                                  {selectedVariation.upholstery?.name && (
                                    <li>Upholstery: {selectedVariation.upholstery.name}</li>
                                  )}
                                  {selectedVariation.color?.name && (
                                    <li>Color: {selectedVariation.color.name}</li>
                                  )}
                                </ul>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                      {selectedVariation != null && (
                        <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-cream-200">
                          {selectedVariation.stock_status && (
                            <span className={`inline-block px-3 py-1 rounded text-xs font-medium ${isInStock(selectedVariation)
                              ? 'bg-green-100 text-green-800'
                              : 'bg-yellow-100 text-yellow-800'
                              }`}>
                              {formatStockStatus(selectedVariation.stock_status)}
                            </span>
                          )}
                          {selectedVariation.lead_time_days && (
                            <span className="text-xs text-slate-600">Lead time: {selectedVariation.lead_time_days} days</span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Finish / upholstery / laminate / color pickers */}
              <OptionPicker
                className="mb-6"
                productId={product.id}
                sections={[
                  {
                    key: 'finish',
                    label: 'Finish',
                    kind: 'wood',
                    options: product.customizations?.finishes,
                    sources: sourcesFor(product, selectedVariation, 'finish'),
                    selected: selectedFinish,
                    onSelect: (f) => { setSelectedFinish(f); if (f) trackOption('finish', f.name); },
                  },
                  {
                    key: 'upholstery',
                    label: 'Upholstery',
                    kind: 'fabric',
                    options: optionsIfEnabled(product, selectedVariation, 'upholstery', product.customizations?.fabrics),
                    sources: sourcesFor(product, selectedVariation, 'upholstery'),
                    selected: selectedUpholstery,
                    onSelect: (f) => { setSelectedUpholstery(f); if (f) trackOption('upholstery', f.name); },
                  },
                  {
                    key: 'laminate',
                    label: 'Laminate',
                    kind: 'laminate',
                    options: optionsIfEnabled(product, selectedVariation, 'laminates', product.customizations?.laminates),
                    sources: sourcesFor(product, selectedVariation, 'laminate'),
                    selected: selectedLaminate,
                    onSelect: (l) => { setSelectedLaminate(l); if (l) trackOption('laminate', l.name); },
                  },
                  {
                    key: 'color',
                    label: 'Color',
                    options: optionsIfEnabled(product, selectedVariation, 'colors', product.customizations?.colors),
                    selected: selectedFinish,
                    onSelect: (c) => { setSelectedColor(c); if (c) trackOption('color', c.name); },
                  },
                ]}
              />

              {/* Hardware / other special-order catalogs have no option group */}
              {(sourcesFor(product, selectedVariation, 'hardware') || sourcesFor(product, selectedVariation, 'other')) && (
                <SupplierLinks
                  className="mb-6"
                  productId={product.id}
                  sources={[
                    ...(sourcesFor(product, selectedVariation, 'hardware') || []),
                    ...(sourcesFor(product, selectedVariation, 'other') || []),
                  ]}
                />
              )}

              {/* Custom Requests / Notes */}
              <div className="mb-6">
                <button
                  type="button"
                  onClick={() => setNotesExpanded(!notesExpanded)}
                  className="flex items-center justify-between w-full text-left text-sm font-medium text-slate-700 py-2 px-3 rounded-lg hover:bg-cream-100 transition-colors"
                >
                  <span>Custom Requests / Notes</span>
                  <svg
                    className={`w-5 h-5 text-slate-500 transition-transform ${notesExpanded ? 'rotate-180' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {hasAnySources(product, selectedVariation) && (
                  <p className="px-3 text-xs text-slate-500">
                    Ordering from a supplier catalog? Add the pattern name/number here.
                  </p>
                )}
                {notesExpanded && (
                  <textarea
                    value={customNotes}
                    onChange={(e) => setCustomNotes(e.target.value)}
                    placeholder={hasAnySources(product, selectedVariation)
                      ? 'e.g. Wilsonart 7960K-07 Natural Ash laminate. Add any other requests or notes for this product…'
                      : 'Add custom requests, special instructions, or notes for this product...'}
                    rows={4}
                    className="w-full mt-2 px-4 py-3 border border-cream-300 bg-white text-slate-800 placeholder-slate-400 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 text-base resize-y min-h-[100px]"
                  />
                )}
              </div>

              {/* Quantity Selector */}
              <div className="mb-6">
                <label className="block text-sm font-medium text-slate-700 mb-3">
                  Quantity
                </label>
                <div className="flex items-center gap-2 sm:gap-3">
                  <button
                    onClick={() => setQuantity(Math.max(1, quantity - 1))}
                    className="w-12 h-12 sm:w-14 sm:h-14 flex items-center justify-center bg-white border border-cream-300 rounded-lg hover:bg-cream-100 transition-colors text-slate-800 font-bold text-xl min-w-[48px] min-h-[48px]"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-20 sm:w-24 h-12 sm:h-14 text-center border border-cream-300 bg-white text-slate-800 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-primary-500 font-semibold text-base sm:text-lg"
                    min="1"
                  />
                  <button
                    onClick={() => setQuantity(quantity + 1)}
                    className="w-12 h-12 sm:w-14 sm:h-14 flex items-center justify-center bg-white border border-cream-300 rounded-lg hover:bg-cream-100 transition-colors text-slate-800 font-bold text-xl min-w-[48px] min-h-[48px]"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Action Buttons */}
              <div>
                <Button
                  variant="primary"
                  className="w-full text-base py-3 px-6"
                  onClick={handleAddToCart}
                >
                  <svg className="w-5 h-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  Add {quantity} to Cart
                </Button>
                {changeBaseUrl && (
                  <Link to={changeBaseUrl} className="mt-3 block">
                    <Button variant="outline" className="w-full text-base py-3 px-6">
                      Change the base
                    </Button>
                  </Link>
                )}
              </div>

              {/* Lead Time */}
              {product.lead_time_days && (
                <p className="text-sm text-slate-600 mt-4 text-center">
                  Estimated Lead Time: {product.lead_time_days} days
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* More from this Family */}
      {familyProducts.length > 0 && (
        <section className="bg-cream-50 border-t border-cream-200">
          <div className="container mx-auto px-4 py-12 max-w-7xl">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-800">More from this Family</h2>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                {currentFamily?.catalog_pdf_url && (
                  <PdfPreviewButton
                    url={currentFamily.catalog_pdf_url}
                    title={`${currentFamily.name} family catalog`}
                    label="View Product Family Catalog"
                    className="inline-flex items-center justify-center gap-2 rounded-md border-2 border-primary-500 bg-transparent px-4 py-2 text-sm font-medium text-primary-500 transition-colors hover:bg-primary-500/10 min-h-[44px] sm:min-h-[40px]"
                    onOpen={() => trackDownload({
                      url: resolveFileUrl(currentFamily.catalog_pdf_url),
                      label: `${currentFamily.name} family catalog`,
                      type: 'catalog',
                      productId: product.id,
                    })}
                  />
                )}
                {currentFamily && (
                  <Link
                    to={`/families/${currentFamily.slug || currentFamily.id}`}
                    className="text-primary-600 hover:text-primary-700 font-medium flex items-center gap-1 whitespace-nowrap"
                  >
                    View Collection <span aria-hidden="true">&rarr;</span>
                  </Link>
                )}
              </div>
            </div>
            <ProductCarousel>
              {familyProducts.map((item) => {
                const categoryName = typeof item.category === 'string' ? item.category : item.category?.name;
                const normalized = {
                  id: item.product_id ?? item.id,
                  slug: item.product_slug ?? item.slug,
                  name: item.name,
                  primary_image_url: item.primary_image_url,
                  variation_id: item.variation_id ?? undefined,
                  base_price: item.base_price ?? 0,
                  short_description: item.short_description,
                  category: categoryName,
                  hover_images: item.hover_images,
                  lead_time_days: item.lead_time_days,
                };
                const key = item.variation_id ? `var-${item.variation_id}` : `product-${item.product_id ?? item.id}`;
                return (
                  <ProductCard
                    key={key}
                    product={normalized}
                    onQuickView={handleQuickView}
                  />
                );
              })}
            </ProductCarousel>
          </div>
        </section>
      )}

      {/* Related Products */}
      {relatedProducts.length > 0 && (
        <section className="bg-white border-t border-cream-200">
          <div className="container mx-auto px-4 py-12 max-w-7xl">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6 sm:mb-8">
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-800">Recommended Products</h2>
              <Link
                  to={`/products/${product.id}/related`}
                  className="text-primary-600 hover:text-primary-700 font-medium flex items-center gap-1"
                >
                  See All <span aria-hidden="true">&rarr;</span>
                </Link>
            </div>
            <ProductCarousel>
              {relatedProducts.slice(0, 20).map((relatedProduct) => (
                <ProductCard
                  key={relatedProduct.id}
                  product={relatedProduct}
                  onQuickView={handleQuickView}
                />
              ))}
            </ProductCarousel>
          </div>
        </section>
      )}

      <QuickViewModal
        product={quickViewProduct}
        isOpen={!!quickViewProduct}
        onClose={() => setQuickViewProduct(null)}
      />

      {lightboxImages.length > 0 && (
        <Suspense fallback={null}>
          <ImageLightboxModal
            isOpen={lightboxOpen}
            onClose={() => setLightboxOpen(false)}
            images={lightboxImages}
            initialIndex={lightboxInitialIndex}
            showDisclaimer={isShowingBaseImageForVariation}
          />
        </Suspense>
      )}
    </div>
  );
};

export default ProductDetailPage;



