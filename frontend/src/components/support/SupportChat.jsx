import { lazy, Suspense, useEffect, useRef } from 'react';
import { useSupportChat } from './supportChatContext';
import { EAGLE_MARK, launcherBottom } from './brand';

// The panel loads on first open, so visitors who never use Eagle Bot only
// download the launcher
const SupportChatPanel = lazy(() => import('./SupportChatPanel'));

/**
 * Eagle Bot launcher: never opens itself, no sound, no greeting
 * bubble. 44px+ target, inset from the safe area and clear of the bottom edge
 * (and of the admin page-editing toolbar when it's showing).
 */
const SupportChat = () => {
  const { isOpen, open, close, lift } = useSupportChat();
  const launcherRef = useRef(null);
  const wasOpen = useRef(false);

  // Focus returns to the launcher when the panel closes
  useEffect(() => {
    if (wasOpen.current && !isOpen) launcherRef.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        onClick={isOpen ? close : open}
        aria-expanded={isOpen}
        aria-controls="eagle-chair-chat"
        aria-label={isOpen ? 'Close Eagle Bot' : 'Ask Eagle Bot, Eagle Chair\'s automated assistant'}
        style={{ bottom: launcherBottom(lift) }}
        className={`fixed z-40 right-[max(1rem,env(safe-area-inset-right))] min-h-11 min-w-11 inline-flex items-center gap-2.5 rounded-full border border-stone-200 bg-white py-1.5 pl-1.5 pr-4 text-sm font-semibold text-stone-900 shadow-lg shadow-black/30 transition-colors hover:border-primary-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 print:hidden ${isOpen ? 'max-md:hidden' : ''}`}
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-primary-500 p-1.5" aria-hidden="true">
          <img src={EAGLE_MARK} alt="" className="h-full w-full object-contain" />
        </span>
        <span>{isOpen ? 'Close Eagle Bot' : 'Ask Eagle Bot'}</span>
      </button>
      {isOpen && (
        <Suspense fallback={null}>
          <SupportChatPanel />
        </Suspense>
      )}
    </>
  );
};

export default SupportChat;
