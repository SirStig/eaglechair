import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import supportChatService from '../../services/supportChatService';
import { trackEvent } from '../../utils/analytics';
import { SupportChatContext } from './supportChatContext';
import EditModeContext from '../../contexts/EditModeContext';

/**
 * Eagle Bot state. Mounted in Layout, which stays mounted across public
 * routes, so following a product link keeps the thread and the open panel.
 *
 * The server decides every reply; this only keeps the thread for display,
 * sends actions, and caches product details for expand / quick view.
 */

// Shown only when the guide can't be reached at all (no server reply)
const OFFLINE_TEXT = "Eagle Bot can't connect right now. Check your connection, then try again.";

let nextId = 1;
const newId = () => `m${nextId++}`;

const TRACKED = new Set(['search', 'rep_search', 'quote_start', 'quote_submit', 'cart_add', 'product_interaction']);

const sendAnalytics = (track) => {
  if (!Array.isArray(track)) return;
  for (const item of track) {
    if (!item || !TRACKED.has(item.type)) continue;
    const { type, ...rest } = item;
    // resource_type marks the event as coming from the guide, next to the
    // same events from the catalog, quote form and rep map
    trackEvent(type, { ...rest, resource_type: 'chat' });
  }
};

export const SupportChatProvider = ({ children, isMobileMenuOpen = false }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [thread, setThread] = useState([]);
  const [input, setInput] = useState({ mode: 'text' });
  const [pending, setPending] = useState(false);
  const [quoteItems, setQuoteItems] = useState(0);
  const [view, setView] = useState(null); // { productId } while quick view is open
  const [details, setDetails] = useState({}); // productId -> detail | 'loading' | 'error'
  const startedRef = useRef(false);
  // Admins see the page-editing toolbar in the same corner (EditModeToggle):
  // the chat sits above it instead of under it
  const editMode = useContext(EditModeContext);
  const lift = editMode?.isAdmin ? '4.25rem' : '0px';
  const pendingRef = useRef(false);

  const append = useCallback((message) => setThread((prev) => [...prev, { id: newId(), ...message }]), []);

  const applyResponse = useCallback((data) => {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.blocks) && data.blocks.length) append({ role: 'guide', blocks: data.blocks });
    if (data.input) setInput(data.input);
    if (typeof data.quote_items === 'number') setQuoteItems(data.quote_items);
    sendAnalytics(data.track);
  }, [append]);

  /**
   * Send one action. `echo` is what the customer's own bubble shows (the
   * button label or their typed text); omit it for silent actions.
   */
  const send = useCallback(async (action, echo) => {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setPending(true);
    if (echo) append({ role: 'user', text: echo });
    try {
      const data = await supportChatService.send(action);
      applyResponse(data);
      return data;
    } catch (error) {
      // 409/429 replies still carry template blocks from the server
      if (error?.data?.blocks) {
        applyResponse(error.data);
      } else {
        append({ role: 'guide', blocks: [{ type: 'text', text: OFFLINE_TEXT }] });
      }
      return null;
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }, [append, applyResponse]);

  const open = useCallback(() => {
    setIsOpen(true);
    if (!startedRef.current) {
      startedRef.current = true;
      send({ type: 'open' });
    }
  }, [send]);

  const close = useCallback(() => {
    setIsOpen(false);
    setView(null);
  }, []);

  const loadDetail = useCallback(async (productId) => {
    if (details[productId] && details[productId] !== 'error') return details[productId];
    setDetails((prev) => ({ ...prev, [productId]: 'loading' }));
    try {
      const data = await supportChatService.send({ type: 'product_detail', product_id: productId });
      sendAnalytics(data?.track);
      const detail = data?.detail || 'error';
      setDetails((prev) => ({ ...prev, [productId]: detail }));
      return detail;
    } catch {
      setDetails((prev) => ({ ...prev, [productId]: 'error' }));
      return 'error';
    }
  }, [details]);

  const openQuickView = useCallback((productId) => {
    setView({ productId });
    loadDetail(productId);
  }, [loadDetail]);

  const closeQuickView = useCallback(() => setView(null), []);

  // Footer contact link: recorded as a handoff, nothing added to the thread
  const recordHandoff = useCallback(() => {
    supportChatService.send({ type: 'handoff' }).catch(() => {});
  }, []);

  const restart = useCallback(() => {
    setThread([]);
    setView(null);
    send({ type: 'reset' });
  }, [send]);

  // The mobile menu takes the screen: the guide steps aside
  useEffect(() => {
    if (isMobileMenuOpen) setIsOpen(false);
  }, [isMobileMenuOpen]);

  const value = useMemo(() => ({
    isOpen, open, close, thread, input, pending, quoteItems, send, lift,
    view, openQuickView, closeQuickView, details, loadDetail, recordHandoff, restart,
  }), [isOpen, open, close, thread, input, pending, quoteItems, send, lift,
    view, openQuickView, closeQuickView, details, loadDetail, recordHandoff, restart]);

  return <SupportChatContext.Provider value={value}>{children}</SupportChatContext.Provider>;
};
