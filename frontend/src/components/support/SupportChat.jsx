import { lazy, Suspense, useEffect, useRef } from 'react';
import { MessageSquare } from 'lucide-react';
import { useSupportChat } from './supportChatContext';

// The panel loads on first open, so visitors who never use the guide only
// download the launcher
const SupportChatPanel = lazy(() => import('./SupportChatPanel'));

/**
 * Quiet launcher: never opens itself, no sound, no greeting bubble.
 * 44px+ target, inset from the safe area and clear of the bottom edge.
 */
const SupportChat = () => {
  const { isOpen, open, close } = useSupportChat();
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
        aria-controls="site-guide-panel"
        className={`fixed z-40 right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))] min-h-11 min-w-11 inline-flex items-center gap-2 rounded-full border border-dark-400 bg-dark-700/95 px-4 py-2.5 text-sm font-medium text-dark-50 shadow-lg shadow-black/30 backdrop-blur transition-colors hover:border-primary-500/60 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${isOpen ? 'max-md:hidden' : ''}`}
      >
        <MessageSquare className="h-4 w-4 text-primary-500" aria-hidden="true" />
        <span>{isOpen ? 'Close guide' : 'Site guide'}</span>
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
