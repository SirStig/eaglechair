import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Check, Minus, Plus } from 'lucide-react';
import SEOHead from '../components/SEOHead';
import Button from '../components/ui/Button';
import LoadingSpinner from '../components/ui/LoadingSpinner';
import ResponsiveImage from '../components/ui/ResponsiveImage';
import BarstoolStage from '../components/barstools/BarstoolStage';
import barstoolService from '../services/barstoolService';
import productService from '../services/productService';
import { useCartStore } from '../store/cartStore';
import { useUrlState, useSetUrlParams } from '../hooks/useUrlState';
import { useToast } from '../contexts/ToastContext';
import { buildProductUrl, formatPrice, getProductImage, resolveImageUrl, variationHasOwnImage } from '../utils/apiHelpers';
import logger from '../utils/logger';
import AdminEditLink from '../components/admin/ui/AdminEditLink';
import { barstoolAdminEdit } from '../components/admin/ui/adminEditUrl';

const CONTEXT = 'BarstoolCustomizePage';

const formatAddOn = (cents) => {
  if (!cents) return 'Included';
  return `${cents > 0 ? '+' : '−'}${formatPrice(Math.abs(cents))}`;
};

// Product page options are linked by id, or by name for plain-string options
const findOption = (options, raw) => {
  if (raw == null || !Array.isArray(options)) return null;
  return options.find((opt) => String(opt && typeof opt === 'object' ? (opt.id ?? opt.name) : opt) === raw) || null;
};

const optionName = (opt) => (opt && typeof opt === 'object' ? opt.name : opt) || null;

const variationLabel = (v) =>
  v.name || v.sku || [v.finish?.name, v.upholstery?.name].filter(Boolean).join(' / ') || `Variation ${v.id}`;

const variationPhoto = (variation) => {
  if (!variationHasOwnImage(variation)) return null;
  if (variation.primary_image_url) return variation.primary_image_url;
  const images = typeof variation.images === 'string' ? JSON.parse(variation.images) : variation.images;
  return images?.[0] || null;
};

const PageShell = ({ children }) => (
  <div className="min-h-screen bg-cream-50 pb-32 lg:pb-16">
    <div className="container mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">{children}</div>
  </div>
);

const Notice = ({ title, children, action }) => (
  <div className="mx-auto max-w-xl rounded-2xl border border-cream-200 bg-white p-8 text-center">
    <AlertCircle className="mx-auto mb-4 h-10 w-10 text-primary-600" aria-hidden="true" />
    <h1 className="mb-2 font-serif text-2xl font-bold text-slate-800">{title}</h1>
    <p className="mb-6 text-slate-600">{children}</p>
    {action}
  </div>
);

const TopCard = ({ top, current }) => {
  const product = top.product;
  return (
    <Link
      to={`/customize/barstools/${encodeURIComponent(product.slug)}`}
      aria-current={current ? 'page' : undefined}
      className={`group flex flex-col overflow-hidden rounded-xl border-2 bg-white transition-colors ${
        current ? 'border-primary-500' : 'border-cream-200 hover:border-primary-300'
      }`}
    >
      <div className="aspect-[3/4] bg-white p-3">
        <ResponsiveImage
          src={getProductImage(product)}
          sizes="(min-width: 1024px) 240px, 45vw"
          alt={product.name}
          className="h-full w-full object-contain mix-blend-multiply transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
      <div className="border-t border-cream-100 p-3">
        <p className="truncate font-semibold text-slate-800">{product.name}</p>
        <p className="text-xs text-slate-500">
          {product.model_number} · {top.base_count} base{top.base_count === 1 ? '' : 's'}
        </p>
      </div>
    </Link>
  );
};

const TopPicker = ({ tops, loading }) => (
  <PageShell>
    <SEOHead
      title="Customize a Barstool | Eagle Chair"
      description="Pair an Eagle Chair barstool with the base that fits your space and request a quote."
      url="/customize/barstools"
    />
    <header className="mb-8 max-w-2xl">
      <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary-700">Customize</p>
      <h1 className="mb-3 font-serif text-3xl font-bold text-slate-800 sm:text-4xl">Change the base</h1>
      <p className="text-slate-600">Pick a barstool, then choose the base it sits on. Finish and fabric stay as you choose them on the product page.</p>
    </header>
    {loading ? (
      <LoadingSpinner size="lg" tone="dark" label="Loading barstools" />
    ) : tops.length === 0 ? (
      <Notice title="No customizable barstools yet" action={<Link to="/products"><Button>Browse products</Button></Link>}>
        Base options aren’t available right now. Our team can still quote any base combination.
      </Notice>
    ) : (
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {tops.map((top) => (
          <li key={top.id}><TopCard top={top} /></li>
        ))}
      </ul>
    )}
  </PageShell>
);

const QuantityStepper = ({ value, onChange }) => (
  <div className="flex items-center rounded-lg border-2 border-cream-300 bg-white">
    <button
      type="button"
      onClick={() => onChange(Math.max(1, value - 1))}
      disabled={value <= 1}
      className="flex h-11 w-11 items-center justify-center text-slate-700 hover:bg-cream-50 disabled:opacity-40"
      aria-label="Decrease quantity"
    >
      <Minus className="h-4 w-4" />
    </button>
    <input
      type="number"
      min={1}
      value={value}
      onChange={(e) => onChange(Math.max(1, Math.floor(Number(e.target.value)) || 1))}
      className="h-11 w-14 border-x-2 border-cream-300 text-center font-semibold text-slate-800 [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none"
      aria-label="Quantity"
    />
    <button
      type="button"
      onClick={() => onChange(value + 1)}
      className="flex h-11 w-11 items-center justify-center text-slate-700 hover:bg-cream-50"
      aria-label="Increase quantity"
    >
      <Plus className="h-4 w-4" />
    </button>
  </div>
);

/**
 * Barstool base customizer: one customizable top, its compatible bases, and
 * the stacked (or side-by-side) preview. Variation / finish / upholstery come
 * from the product page via the query string and go into the quote line
 * along with the base.
 */
const BarstoolCustomizePage = () => {
  const { productSlug } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const addItem = useCartStore((s) => s.addItem);
  const setParams = useSetUrlParams();
  const [variationId] = useUrlState('variation', null, { type: 'number' });
  const [finishParam] = useUrlState('finish', null);
  const [colorParam] = useUrlState('color', null);
  const [upholsteryParam] = useUrlState('upholstery', null);
  const [baseParam] = useUrlState('base', null, { type: 'number' });

  const [tops, setTops] = useState([]);
  const [topsLoading, setTopsLoading] = useState(true);
  const [top, setTop] = useState(null);
  const [topState, setTopState] = useState('loading');
  const [customizations, setCustomizations] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    barstoolService.listTops()
      .then((list) => setTops(Array.isArray(list) ? list : []))
      .catch((err) => logger.error(CONTEXT, 'Failed to load barstools', err))
      .finally(() => setTopsLoading(false));
  }, []);

  useEffect(() => {
    if (!productSlug) return undefined;
    let cancelled = false;
    setTopState('loading');
    setAdded(false);
    barstoolService.getTop(productSlug)
      .then((data) => {
        if (cancelled) return;
        setTop(data);
        setTopState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setTop(null);
        setTopState(err?.status === 404 ? 'missing' : 'error');
      });
    return () => { cancelled = true; };
  }, [productSlug]);

  // Finish / fabric names only live on the product detail payload; skip the
  // request unless the visitor arrived with one picked.
  const hasOptionParams = Boolean(finishParam || colorParam || upholsteryParam);
  useEffect(() => {
    if (!productSlug || !hasOptionParams) {
      setCustomizations(null);
      return undefined;
    }
    let cancelled = false;
    productService.getProductById(productSlug, { preferSlug: true })
      .then(({ data }) => { if (!cancelled) setCustomizations(data?.customizations || null); })
      .catch((err) => logger.warn(CONTEXT, 'Could not load product options', err));
    return () => { cancelled = true; };
  }, [productSlug, hasOptionParams]);

  const bases = useMemo(() => top?.bases || [], [top]);
  const requestedBase = baseParam != null ? bases.find((b) => b.id === baseParam) : null;
  const staleBase = baseParam != null && topState === 'ready' && !requestedBase;
  const selectedBase = requestedBase || bases.find((b) => b.id === top?.default_base_id) || bases[0] || null;
  const variation = variationId != null ? top?.variations?.find((v) => v.id === variationId) || null : null;
  const finish = findOption(customizations?.finishes, finishParam) || findOption(customizations?.colors, colorParam);
  const upholstery = findOption(customizations?.fabrics, upholsteryParam);
  const product = top?.product;

  const selectBase = (base) => {
    setAdded(false);
    setParams({ base: base.id === top?.default_base_id ? null : base.id });
  };

  if (!productSlug) return <TopPicker tops={tops} loading={topsLoading} />;

  if (topState === 'loading') {
    return <PageShell><LoadingSpinner size="lg" tone="dark" label="Loading barstool" /></PageShell>;
  }

  if (topState !== 'ready') {
    return (
      <PageShell>
        <SEOHead title="Barstool not found | Eagle Chair" url={`/customize/barstools/${productSlug}`} noindex />
        <Notice
          title={topState === 'missing' ? 'This barstool can’t be customized' : 'Something went wrong'}
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Link to="/customize/barstools"><Button>See customizable barstools</Button></Link>
              {topState === 'error' && <Button variant="outline" onClick={() => navigate(0)}>Try again</Button>}
            </div>
          }
        >
          {topState === 'missing'
            ? 'Its base options were removed or the link is out of date. Our team can still quote any base combination.'
            : 'We couldn’t load the base options. Check your connection and try again.'}
        </Notice>
      </PageShell>
    );
  }

  const productUrl = (() => {
    const url = buildProductUrl(product, variation?.id);
    const extra = new URLSearchParams();
    if (finishParam) extra.set('finish', finishParam);
    if (colorParam) extra.set('color', colorParam);
    if (upholsteryParam) extra.set('upholstery', upholsteryParam);
    const query = extra.toString();
    return query ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url;
  })();

  const stageTop = {
    name: product.name,
    cutoutUrl: top.cutout_url,
    photoUrl: top.photo_url || variationPhoto(variation) || product.primary_image_url || product.thumbnail,
    nudge: top.nudge_y,
    nudgeX: top.nudge_x,
    scale: top.scale,
  };
  const stageBase = selectedBase && {
    name: selectedBase.name,
    cutoutUrl: selectedBase.cutout_url,
    photoUrl: selectedBase.photo_url,
    nudge: selectedBase.nudge_y,
    nudgeX: selectedBase.nudge_x,
    scale: selectedBase.scale,
  };

  const listPrice = product.base_price || 0;
  const addOn = selectedBase?.price_adjustment || 0;
  const selections = [
    variation && ['Variation', variationLabel(variation)],
    finish && ['Finish', optionName(finish)],
    upholstery && ['Upholstery', optionName(upholstery)],
  ].filter(Boolean);

  const handleAdd = async () => {
    if (!selectedBase) return;
    setAdding(true);
    try {
      await addItem(product, quantity, {
        finish: finish || null,
        upholstery: upholstery || null,
        variation: variation || null,
        barstool_base: { id: selectedBase.id, name: selectedBase.name, price_adjustment: selectedBase.price_adjustment },
      });
      setAdded(true);
      toast.success(`${product.name} with ${selectedBase.name} added to your quote`);
    } catch (err) {
      logger.error(CONTEXT, 'Add to quote failed', err);
      toast.error(err?.message?.includes('base') ? err.message : 'Could not add to your quote. Please try again.');
    } finally {
      setAdding(false);
    }
  };

  const priceSummary = (
    <dl className="space-y-1 text-sm">
      {listPrice > 0 && (
        <div className="flex justify-between gap-4 text-slate-600">
          <dt>Barstool (list)</dt>
          <dd className="tabular-nums">{formatPrice(listPrice)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-4 text-slate-600">
        <dt>Base</dt>
        <dd className="tabular-nums">{formatAddOn(addOn)}</dd>
      </div>
      {listPrice > 0 && (
        <div className="flex justify-between gap-4 border-t border-cream-200 pt-1 font-semibold text-slate-800">
          <dt>Each</dt>
          <dd className="tabular-nums">{formatPrice(listPrice + addOn)}</dd>
        </div>
      )}
    </dl>
  );

  const addButton = (
    <Button onClick={handleAdd} disabled={!selectedBase || adding} className="flex-1 whitespace-nowrap py-3">
      {adding ? 'Adding…' : added ? <><Check className="mr-1.5 h-4 w-4" /> Added</> : 'Add to Quote'}
    </Button>
  );

  return (
    <PageShell>
      <SEOHead
        title={`Customize ${product.name} | Eagle Chair`}
        description={`Choose the base for the ${product.name} barstool and request a quote.`}
        url={`/customize/barstools/${product.slug}`}
        image={product.primary_image_url}
      />

      <Link to={productUrl} className="mb-6 inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-primary-700">
        <ArrowLeft className="h-4 w-4" /> Back to {product.name}
      </Link>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-12">
        <div className="min-w-0">
          <BarstoolStage top={stageTop} base={stageBase} priority />
          {staleBase && (
            <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
              The base in this link is no longer offered for this barstool, so {selectedBase ? `${selectedBase.name} is shown instead` : 'none is selected'}.
            </p>
          )}
        </div>

        <div className="min-w-0 space-y-8">
          <header>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary-700">Change the base</p>
            <h1 className="font-serif text-3xl font-bold text-slate-800">{product.name}</h1>
            <AdminEditLink to={barstoolAdminEdit(product)?.href} label="Edit Customizer" className="mt-2" />
            {product.model_number && <p className="mt-1 text-slate-600">Model {product.model_number}</p>}
            {selections.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2">
                {selections.map(([label, value]) => (
                  <li key={label} className="rounded-md border border-cream-200 bg-white px-2.5 py-1 text-sm text-slate-700">
                    <span className="text-slate-500">{label}:</span> {value}
                  </li>
                ))}
              </ul>
            )}
            <Link to={productUrl} className="mt-2 inline-block text-sm font-medium text-primary-700 hover:underline">
              {selections.length ? 'Change finish or fabric' : 'Choose finish and fabric'}
            </Link>
          </header>

          {tops.length > 1 && (
            <section aria-labelledby="top-heading">
              <h2 id="top-heading" className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-700">Barstool</h2>
              <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
                {tops.map((t) => (
                  <div key={t.id} className="w-28 shrink-0 snap-start">
                    <TopCard top={t} current={t.product.slug === product.slug} />
                  </div>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="base-heading">
            <h2 id="base-heading" className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-700">Base</h2>
            {bases.length === 0 ? (
              <p className="rounded-lg border border-cream-200 bg-white p-4 text-sm text-slate-600">
                No bases are offered for this barstool right now. Add it from the product page and note the base you want.
              </p>
            ) : (
              <div
                role="radiogroup"
                aria-labelledby="base-heading"
                className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0 lg:flex-col lg:overflow-visible lg:pb-0"
              >
                {bases.map((base) => {
                  const checked = base.id === selectedBase?.id;
                  const thumb = base.photo_url || base.cutout_url;
                  return (
                    <button
                      key={base.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      onClick={() => selectBase(base)}
                      className={`flex w-40 shrink-0 snap-start flex-col gap-2 rounded-xl border-2 bg-white p-2 text-left transition-colors lg:w-full lg:flex-row lg:items-center lg:gap-3 ${
                        checked ? 'border-primary-500' : 'border-cream-200 hover:border-primary-300'
                      }`}
                    >
                      <span className="block aspect-square w-full shrink-0 overflow-hidden rounded-lg bg-white lg:h-16 lg:w-16">
                        {thumb && (
                          <ResponsiveImage
                            src={resolveImageUrl(thumb)}
                            alt=""
                            sizes="160px"
                            fullResolution={false}
                            loading="lazy"
                            className="h-full w-full object-contain mix-blend-multiply"
                          />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-slate-800">{base.name}</span>
                        <span className="block text-sm text-slate-500">{formatAddOn(base.price_adjustment)}</span>
                        {base.description && <span className="mt-0.5 hidden text-xs text-slate-500 lg:line-clamp-2">{base.description}</span>}
                      </span>
                      {checked && <Check className="hidden h-5 w-5 shrink-0 text-primary-600 lg:block" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="hidden space-y-4 rounded-2xl border border-cream-200 bg-white p-5 lg:block" aria-label="Quote">
            {priceSummary}
            <p className="text-xs text-slate-500">List pricing. Your account pricing is applied on the quote.</p>
            <div className="flex items-center gap-3">
              <QuantityStepper value={quantity} onChange={setQuantity} />
              {addButton}
            </div>
            {added && (
              <Link to="/cart" className="block text-center text-sm font-medium text-primary-700 hover:underline">View quote cart</Link>
            )}
          </section>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-cream-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-xl items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-semibold text-slate-800">{selectedBase?.name || 'No base'}</p>
            <p className="truncate text-slate-600">
              {listPrice > 0 ? `${formatPrice(listPrice)} · ` : ''}Base {formatAddOn(addOn)}
            </p>
            {added && <Link to="/cart" className="text-xs font-medium text-primary-700 underline">View quote cart</Link>}
          </div>
          <QuantityStepper value={quantity} onChange={setQuantity} />
          {addButton}
        </div>
      </div>
    </PageShell>
  );
};

export default BarstoolCustomizePage;
