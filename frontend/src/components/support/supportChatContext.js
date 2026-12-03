import { createContext, useContext } from 'react';

export const SupportChatContext = createContext(null);

export const useSupportChat = () => {
  const ctx = useContext(SupportChatContext);
  if (!ctx) throw new Error('useSupportChat must be used inside SupportChatProvider');
  return ctx;
};
