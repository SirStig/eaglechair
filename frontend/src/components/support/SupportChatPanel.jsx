import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, FileText, Mail, Phone, Plus, RotateCcw, X } from 'lucide-react';
import { useSupportChat } from './supportChatContext';
import { EAGLE_MARK, launcherBottom } from './brand';
import { safeHref, safeImage } from './safeLinks';
import ResponsiveImage from '../ui/ResponsiveImage';
import SpecSymbols from '../ui/SpecSymbols';
import useSpecProfile from '../../hooks/useSpecProfile';
import { getSpecItems } from '../../utils/specSymbols';
import { resolveImageUrl } from '../../utils/apiHelpers';
import { useSiteSettings } from '../../hooks/useContent';
import { salesContact, telHref, mailtoHref } from '../../utils/contactLinks';

/**
 * The Eagle Bot panel. Everything here renders server data as text: no
 * HTML from the API, and every link goes through safeHref().
 *
 * Phone (< 768px): a sheet from below the header to the bottom of the visual
 * viewport (so the composer stays above the keyboard). Quick view replaces
 * the thread. Tablet: a 400px dock; quick view stacks inside it. Desktop
 * (>= 1024px): the dock widens to 720px for quick view, thread beside detail.
 */

const PHONE_QUERY = '(max-width: 767px)';
const DESKTOP_QUERY = '(min-width: 1024px)';

const useMedia = (query) => {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
};

/** Height hidden by the on-screen keyboard (visual viewport vs layout viewport). */
const useKeyboardInset = (enabled) => {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!enabled || !vv) return undefined;
    const update = () => setInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [enabled]);
  return inset;
};

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const GuideLink = ({ link, onNavigate, className = '' }) => {
  const href = safeHref(link?.kind, link?.href);
  if (!href) return null;
  const base = `inline-flex items-center gap-1.5 rounded-md text-sm text-amber-800 underline-offset-2 hover:text-amber-900 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${className}`;
  if (link.kind === 'route') {
    return <Link to={href} className={base} onClick={onNavigate}>{link.label}</Link>;
  }
  if (link.kind === 'file') {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={base}>
        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        {link.label}
      </a>
    );
  }
  return <a href={href} className={base}>{link.label}</a>;
};

// ---------------------------------------------------------------------------
// Product rows
// ---------------------------------------------------------------------------

const Thumb = ({ src, alt, className }) => {
  const safe = safeImage(src);
  if (!safe) return <div className={`${className} bg-stone-100`} aria-hidden="true" />;
  return (
    <div className={`${className} overflow-hidden bg-white`}>
      <ResponsiveImage src={resolveImageUrl(safe)} alt={alt} sizes="64px" className="h-full w-full object-contain" />
    </div>
  );
};

// Eagle Bot never shows pricing: model number, category and lead time only
const MetaLine = ({ product }) => (
  <p className="mt-0.5 text-xs text-stone-600">
    {[product.model_number, product.category, product.lead_time].filter(Boolean).join(' · ')}
  </p>
);

const SpecBox = ({ detail }) => {
  const profile = useSpecProfile(detail);
  const items = getSpecItems({ ...detail, ...detail.specs }, null, profile);
  if (!items.length) return null;
  // Catalog spec symbols are black, so they sit on a light inset
  return (
    <div className="rounded-md border border-stone-200 bg-white p-2.5 text-xs">
      <SpecSymbols items={items} size="sm" />
    </div>
  );
};

const Materials = ({ detail }) => {
  const facts = [
    detail.frame_material ? `Frame: ${detail.frame_material}` : null,
    detail.flame_certifications?.length ? `Flame: ${detail.flame_certifications.join(', ')}` : null,
    detail.ada_compliant ? 'ADA compliant' : null,
    detail.outdoor ? 'Outdoor rated' : null,
    detail.minimum_order_quantity > 1 ? `Minimum order ${detail.minimum_order_quantity}` : null,
  ].filter(Boolean);
  if (!facts.length) return null;
  return <p className="text-xs text-stone-600">{facts.join(' · ')}</p>;
};

const Documents = ({ detail, onHandoff }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
    {(detail.documents || []).map((doc) => <GuideLink key={doc.href} link={doc} />)}
    {/* No CAD library: offer to request files instead of promising them */}
    <Link to="/contact" onClick={onHandoff} className="text-xs text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline">
      Need CAD or Revit files? Ask Eagle Chair sales
    </Link>
  </div>
);

const ExpandedDetail = ({ productId }) => {
  const { details, recordHandoff } = useSupportChat();
  const detail = details[productId];
  if (!detail || detail === 'loading') return <p className="p-3 text-xs text-stone-500">Loading details…</p>;
  if (detail === 'error') return <p className="p-3 text-xs text-stone-500">Details aren't available right now.</p>;
  return (
    <div className="space-y-2.5 p-3">
      {detail.short_description && <p className="text-xs leading-relaxed text-stone-600">{detail.short_description}</p>}
      <SpecBox detail={detail} />
      <Materials detail={detail} />
      <Documents detail={detail} onHandoff={recordHandoff} />
    </div>
  );
};

const ProductRow = ({ product, onNavigate }) => {
  const { send, pending, openQuickView, loadDetail } = useSupportChat();
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const url = safeHref('route', product.url);
  const meta = [product.model_number, product.category].filter(Boolean).join(' · ');

  const toggle = () => {
    if (!expanded) loadDetail(product.id);
    setExpanded((v) => !v);
  };

  const ghost = 'inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-stone-900 hover:bg-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

  return (
    <li className="overflow-hidden rounded-xl border border-stone-200 bg-stone-50">
      <div className="flex gap-3 p-3">
        <Thumb src={product.image} alt="" className="h-14 w-14 flex-shrink-0 rounded-md" />
        <div className="min-w-0 flex-1">
          {/* The name opens the product page; off-site urls render as plain text */}
          {url ? (
            <Link
              to={url}
              onClick={onNavigate}
              title={product.name}
              className="line-clamp-2 text-sm font-semibold leading-snug text-stone-900 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              {product.name}
            </Link>
          ) : (
            <p className="line-clamp-2 text-sm font-semibold leading-snug text-stone-900" title={product.name}>{product.name}</p>
          )}
          {meta && <p className="mt-0.5 truncate text-xs text-stone-600">{meta}</p>}
          {product.lead_time && <p className="truncate text-xs text-stone-500">{product.lead_time}</p>}
          {product.notes?.length > 0 && (
            <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Matches">
              {product.notes.map((note) => (
                <li key={note} className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-inset ring-amber-200">
                  {note}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="flex items-center gap-0.5 border-t border-stone-200 px-1.5 py-1.5">
        <button type="button" onClick={toggle} aria-expanded={expanded} aria-controls={panelId} className={ghost}>
          Details
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => openQuickView(product.id)} className={ghost}>
          Quick view
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => send({ type: 'add_item', product_id: product.id, quantity: 1 }, `Add ${product.name} to my quote request`)}
          className="ml-auto inline-flex h-8 items-center gap-1 rounded-md bg-primary-500 px-2.5 text-xs font-semibold text-dark-900 hover:bg-primary-400 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add to quote
        </button>
      </div>
      <div id={panelId} hidden={!expanded} className="border-t border-stone-200">
        {expanded && (
          <>
            <ExpandedDetail productId={product.id} />
          </>
        )}
      </div>
    </li>
  );
};

// ---------------------------------------------------------------------------
// Other blocks
// ---------------------------------------------------------------------------

const RepCard = ({ block }) => (
  <ul className="space-y-2">
    {(block.reps || []).map((rep, i) => {
      const tel = safeHref('tel', rep.tel);
      const mail = safeHref('mailto', rep.mailto);
      return (
        <li key={`${rep.name}-${i}`} className="rounded-lg border border-stone-200 bg-stone-50 p-3">
          <p className="text-sm font-semibold text-stone-900">{rep.name}</p>
          <p className="text-xs text-stone-600">{[rep.territory, rep.area].filter(Boolean).join(' · ')}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {tel && (
              <a href={tel} className="inline-flex items-center gap-1.5 text-amber-800 hover:text-amber-900">
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />{rep.phone}
              </a>
            )}
            {mail && (
              <a href={mail} className="inline-flex items-center gap-1.5 text-amber-800 hover:text-amber-900">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />Email
              </a>
            )}
          </div>
        </li>
      );
    })}
  </ul>
);

const Choices = ({ block, active }) => {
  const { send, pending } = useSupportChat();
  return (
    <div className="flex flex-wrap gap-2">
      {(block.choices || []).map((choice, i) => {
        const tone = choice.tone === 'primary'
          ? 'bg-primary-500 text-dark-900 font-semibold hover:bg-primary-400 border-transparent'
          : choice.tone === 'quiet'
            ? 'border-transparent text-stone-500 hover:text-stone-900'
            : 'border-stone-300 bg-white text-stone-900 hover:border-amber-500 hover:bg-amber-50';
        return (
          <button
            key={`${choice.label}-${i}`}
            type="button"
            disabled={!active || pending}
            onClick={() => send(choice.action, choice.label)}
            className={`min-h-10 rounded-full border px-3.5 text-sm transition-colors disabled:cursor-default disabled:opacity-40 ${tone}`}
          >
            {choice.label}
          </button>
        );
      })}
    </div>
  );
};

const QuoteSummary = ({ block, active }) => {
  const { send, pending } = useSupportChat();
  const fields = Object.values(block.fields || {});
  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm">
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-stone-500">Your quote request</p>
      <ul className="divide-y divide-stone-200">
        {(block.items || []).map((item) => (
          <li key={`${item.index}-${item.product_id}`} className="flex items-start justify-between gap-2 py-1.5">
            <div className="min-w-0">
              <p className="text-stone-900 [overflow-wrap:anywhere]">{item.quantity} × {item.name}</p>
              <p className="text-xs text-stone-500">
                {[item.model_number, item.finish, item.upholstery, item.notes].filter(Boolean).join(' · ')}
              </p>
            </div>
            {active && (
              <button
                type="button"
                disabled={pending}
                onClick={() => send({ type: 'remove_item', index: item.index }, `Remove ${item.name}`)}
                className="min-h-8 flex-shrink-0 rounded px-1.5 text-xs text-stone-500 hover:text-stone-900"
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {fields.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 border-t border-stone-200 pt-2 text-xs">
          {fields.map((f) => (
            <div key={f.label} className="contents">
              <dt className="whitespace-nowrap text-stone-500">{f.label}</dt>
              <dd className="min-w-0 text-stone-900 [overflow-wrap:anywhere]">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
};

const Block = ({ block, active, onNavigate }) => {
  switch (block?.type) {
    case 'text':
      return (
        <p className="w-fit max-w-full break-words rounded-2xl rounded-tl-md bg-stone-100 px-3 py-2 text-sm leading-relaxed text-stone-900">
          {block.text}
        </p>
      );
    case 'product_cards':
      return (
        <ul className="space-y-2">
          {(block.products || []).map((p) => <ProductRow key={p.id} product={p} onNavigate={onNavigate} />)}
        </ul>
      );
    case 'rep_card':
      return <RepCard block={block} />;
    case 'links':
      return (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {(block.links || []).map((l, i) => <GuideLink key={`${l.href}-${i}`} link={l} onNavigate={onNavigate} />)}
        </div>
      );
    case 'choices':
      // Only the latest step's buttons; older ones are no longer valid
      return active ? <Choices block={block} active /> : null;
    case 'quote_summary':
      return <QuoteSummary block={block} active={active} />;
    default:
      return null; // unknown block types are ignored, never rendered raw
  }
};

// ---------------------------------------------------------------------------
// Quick view
// ---------------------------------------------------------------------------

const QuickView = ({ productId, onBack, onNavigate }) => {
  const { details, send, pending, recordHandoff } = useSupportChat();
  const detail = details[productId];
  const [finishId, setFinishId] = useState('');
  const [upholsteryId, setUpholsteryId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState('');
  const backRef = useRef(null);

  useEffect(() => { backRef.current?.focus(); }, [productId]);

  const ready = detail && detail !== 'loading' && detail !== 'error';
  const minimum = ready ? detail.minimum_order_quantity || 1 : 1;
  const qty = Number(quantity || minimum);
  const qtyValid = Number.isInteger(qty) && qty >= 1 && qty <= 10000;
  const images = ready ? (detail.images || []).map(safeImage).filter(Boolean) : [];
  const url = ready ? safeHref('route', detail.url) : null;

  const add = async () => {
    if (!ready || !qtyValid) return;
    const action = { type: 'add_item', product_id: productId, quantity: qty };
    if (finishId) action.finish_id = Number(finishId);
    if (upholsteryId) action.upholstery_id = Number(upholsteryId);
    if (notes.trim()) action.notes = notes.trim().slice(0, 300);
    const result = await send(action, `Add ${qty} × ${detail.name} to my quote request`);
    if (result) onBack();
  };

  return (
    <section aria-label="Product quick view" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-stone-200 px-3 py-2">
        <button
          ref={backRef}
          type="button"
          onClick={onBack}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm text-stone-900 hover:bg-stone-100"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 [scrollbar-color:#d6d3d1_transparent] [scrollbar-width:thin]">
        {!ready && (
          <p className="text-sm text-stone-500">{detail === 'error' ? "Details aren't available right now." : 'Loading…'}</p>
        )}
        {ready && (
          <>
            {images[0] && (
              <div className="aspect-[4/3] overflow-hidden rounded-lg bg-white">
                <ResponsiveImage src={resolveImageUrl(images[0])} alt={detail.name} sizes="360px" className="h-full w-full object-contain" />
              </div>
            )}
            <div>
              <p role="heading" aria-level={3} className="text-base font-semibold leading-snug text-stone-900">{detail.name}</p>
              <MetaLine product={detail} />
            </div>
            {detail.short_description && <p className="text-sm leading-relaxed text-stone-600">{detail.short_description}</p>}
            <SpecBox detail={detail} />
            <Materials detail={detail} />
            <Documents detail={detail} onHandoff={recordHandoff} />

            <div className="space-y-2.5 border-t border-stone-200 pt-3">
              {detail.options?.finishes?.length > 0 && (
                <label className="block text-xs text-stone-600">
                  Finish (optional)
                  <select
                    value={finishId}
                    onChange={(e) => setFinishId(e.target.value)}
                    className="mt-1 block min-h-10 w-full rounded-md border border-stone-300 bg-white px-2 text-sm text-stone-900"
                  >
                    <option value="">Decide later</option>
                    {detail.options.finishes.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                </label>
              )}
              {detail.options?.upholsteries?.length > 0 && (
                <label className="block text-xs text-stone-600">
                  Upholstery (optional)
                  <select
                    value={upholsteryId}
                    onChange={(e) => setUpholsteryId(e.target.value)}
                    className="mt-1 block min-h-10 w-full rounded-md border border-stone-300 bg-white px-2 text-sm text-stone-900"
                  >
                    <option value="">Decide later</option>
                    {detail.options.upholsteries.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </label>
              )}
              <label className="block text-xs text-stone-600">
                Quantity
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10000}
                  value={quantity}
                  placeholder={String(minimum)}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="mt-1 block min-h-10 w-full rounded-md border border-stone-300 bg-white px-2 text-base text-stone-900 sm:text-sm"
                />
              </label>
              <label className="block text-xs text-stone-600">
                Notes (optional)
                <textarea
                  value={notes}
                  maxLength={300}
                  rows={2}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-base text-stone-900 sm:text-sm"
                />
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={add}
                  disabled={pending || !qtyValid}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-primary-500 px-3 text-sm font-semibold text-dark-900 hover:bg-primary-400 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add to quote request
                </button>
                {url && (
                  <Link to={url} onClick={onNavigate} className="text-sm text-stone-600 underline-offset-2 hover:text-stone-900 hover:underline">
                    View product page
                  </Link>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
};

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------

const Composer = () => {
  const { input, send, pending } = useSupportChat();
  const [value, setValue] = useState('');
  const [stateCode, setStateCode] = useState('');
  const inputRef = useRef(null);
  const mode = input?.mode || 'text';
  const isState = mode === 'field' && input.input_type === 'us_state';

  useEffect(() => {
    setValue('');
    setStateCode('');
  }, [input?.field, mode]);

  useEffect(() => {
    if (!pending && mode !== 'none') inputRef.current?.focus({ preventScroll: true });
  }, [pending, mode, input?.field]);

  if (mode === 'none' || !input) return null;

  if (isState) {
    const options = input.options || [];
    const submitState = (e) => {
      e.preventDefault();
      const option = options.find((o) => o.value === stateCode);
      if (option) send({ type: 'state', value: option.value }, option.label);
    };
    return (
      <form onSubmit={submitState} noValidate className="flex gap-2 border-t border-stone-200 p-3">
        <label className="sr-only" htmlFor="guide-state">{input.label}</label>
        <select
          id="guide-state"
          ref={inputRef}
          value={stateCode}
          autoComplete={input.autocomplete}
          onChange={(e) => setStateCode(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 text-base text-stone-900 sm:text-sm"
        >
          <option value="">Choose a state</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button
          type="submit"
          disabled={pending || !stateCode}
          className="min-h-11 rounded-md bg-primary-500 px-4 text-sm font-semibold text-dark-900 hover:bg-primary-400 disabled:opacity-50"
        >
          OK
        </button>
      </form>
    );
  }

  const field = mode === 'field';
  const type = field ? ({ email: 'email', tel: 'tel' }[input.input_type] || 'text') : 'text';
  const submit = (e) => {
    e.preventDefault();
    const text = value.trim();
    if (!text || pending) return;
    send({ type: 'message', text: text.slice(0, 500) }, text.slice(0, 500));
    setValue('');
  };

  return (
    <form onSubmit={submit} noValidate className="flex gap-2 border-t border-stone-200 p-3">
      <label className="sr-only" htmlFor="guide-input">{field ? input.label : 'Message Eagle Bot'}</label>
      <input
        id="guide-input"
        ref={inputRef}
        type={type}
        inputMode={input.input_type === 'zip' ? 'numeric' : undefined}
        autoComplete={field ? input.autocomplete : 'off'}
        enterKeyHint="send"
        maxLength={500}
        value={value}
        placeholder={field ? input.label : input.placeholder || 'Search products, find a rep, or start a quote'}
        onChange={(e) => setValue(e.target.value)}
        className="min-h-11 min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-3 text-base text-stone-900 placeholder:text-stone-400 focus:border-primary-500 focus:outline-none sm:text-sm"
      />
      <button
        type="submit"
        disabled={pending || !value.trim()}
        className="min-h-11 rounded-md bg-primary-500 px-4 text-sm font-semibold text-dark-900 hover:bg-primary-400 disabled:opacity-50"
      >
        {field ? 'OK' : 'Send'}
      </button>
    </form>
  );
};

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

const SalesFooter = () => {
  const { recordHandoff } = useSupportChat();
  const { data: settings } = useSiteSettings();
  const { phone, email } = salesContact(settings);
  const tel = telHref(phone);
  const mail = mailtoHref(email);
  if (!tel && !mail) return null;
  return (
    <p className="border-t border-stone-200 px-3 py-2 text-xs text-stone-500">
      Talk to Eagle Chair sales:{' '}
      {tel && <a href={tel} onClick={recordHandoff} className="underline-offset-2 hover:text-stone-900 hover:underline">{phone}</a>}
      {tel && mail && ' · '}
      {mail && <a href={mail} onClick={recordHandoff} className="underline-offset-2 hover:text-stone-900 hover:underline">Email sales</a>}
    </p>
  );
};

const SupportChatPanel = () => {
  const { thread, pending, close, restart, view, closeQuickView, lift } = useSupportChat();
  const isPhone = useMedia(PHONE_QUERY);
  const isDesktop = useMedia(DESKTOP_QUERY);
  const keyboard = useKeyboardInset(isPhone);
  const scrollRef = useRef(null);
  const headingRef = useRef(null);
  const titleId = useId();

  // Focus moves into the panel when it opens
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); }, []);

  // Escape closes the quick view first, then the panel
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (view) closeQuickView();
      else close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, close, closeQuickView]);

  // Phone sheet: page behind doesn't scroll while it's open
  useEffect(() => {
    if (!isPhone) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [isPhone]);

  // Keep the newest message in view
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, pending, view]);

  // A route link on a phone closes the sheet so the page is visible; on
  // larger screens the panel stays open beside the page
  const onNavigate = () => { if (isPhone) close(); };

  const lastGuide = useMemo(() => {
    for (let i = thread.length - 1; i >= 0; i -= 1) if (thread[i].role === 'guide') return thread[i].id;
    return null;
  }, [thread]);

  const split = Boolean(view) && isDesktop;
  const showThread = !view || split;
  const hasStarted = thread.some((m) => m.role === 'user');

  const frame = isPhone
    ? 'fixed inset-x-0 top-[var(--header-height)] rounded-none border-x-0 border-b-0'
    : `fixed right-[max(1rem,env(safe-area-inset-right))] rounded-xl ${split ? 'w-[760px]' : 'w-[420px]'} max-w-[calc(100vw-2rem)] h-[640px]`;
  // Docked above the launcher; on a phone the sheet stops above the keyboard
  // and, for admins, above the page-editing toolbar
  const placement = isPhone
    ? { bottom: lift === '0px' ? keyboard : `max(${keyboard}px, ${lift})` }
    : {
      bottom: `calc(${launcherBottom(lift)} + 3.5rem)`,
      maxHeight: `calc(100dvh - var(--header-height) - 1.5rem - 4.75rem - ${lift})`,
    };

  return (
    <div
      id="eagle-chair-chat"
      role="dialog"
      aria-modal={isPhone ? 'true' : 'false'}
      aria-labelledby={titleId}
      className={`${frame} z-40 flex flex-col overflow-hidden border border-stone-300 bg-white shadow-2xl shadow-stone-900/25`}
      style={placement}
    >
      <header className="flex items-start justify-between gap-2 border-b border-stone-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary-500 p-1.5" aria-hidden="true">
            <img src={EAGLE_MARK} alt="" className="h-full w-full object-contain" />
          </span>
          <div className="min-w-0">
            {/* role=heading, not <h2>: the site's mobile h1-h3 sizes are !important */}
            <p id={titleId} ref={headingRef} tabIndex={-1} role="heading" aria-level={2} className="text-sm font-semibold leading-5 text-stone-900 focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0">
              Eagle Bot
            </p>
            <p className="text-xs text-stone-500">Eagle Chair's automated assistant</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {hasStarted && (
            <button
              type="button"
              onClick={restart}
              disabled={pending}
              aria-label="Start over"
              title="Start over"
              className="inline-flex h-10 w-10 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label="Close Eagle Bot"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-stone-900"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1">
        {showThread && (
          <div className={`flex min-h-0 min-w-0 flex-col ${split ? 'w-[360px] flex-shrink-0 border-r border-stone-200' : 'flex-1'}`}>
            <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-4 [scrollbar-color:#d6d3d1_transparent] [scrollbar-width:thin]" aria-live="polite" aria-label="Conversation with Eagle Bot">
              {thread.map((message) => (
                message.role === 'user' ? (
                  <p key={message.id} className="ml-auto w-fit max-w-[85%] break-words rounded-2xl rounded-tr-md bg-amber-50 px-3 py-2 text-sm text-stone-900 ring-1 ring-inset ring-amber-200">
                    {message.text}
                  </p>
                ) : (
                  <div key={message.id} className="flex gap-2">
                    <span className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary-500 p-1" aria-hidden="true">
                      <img src={EAGLE_MARK} alt="" className="h-full w-full object-contain" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-2">
                      <span className="sr-only">Eagle Bot:</span>
                      {message.blocks.map((block, i) => (
                        <Block key={i} block={block} active={message.id === lastGuide} onNavigate={onNavigate} />
                      ))}
                    </div>
                  </div>
                )
              ))}
              {pending && <p className="text-xs text-stone-500" role="status">Eagle Bot is looking that up…</p>}
            </div>
            <Composer />
            {hasStarted && <SalesFooter />}
          </div>
        )}
        {view && (
          <QuickView
            key={view.productId}
            productId={view.productId}
            onBack={closeQuickView}
            onNavigate={onNavigate}
          />
        )}
      </div>
    </div>
  );
};

export default SupportChatPanel;
