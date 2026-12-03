import { api } from '../config/apiClient';

/**
 * Eagle Chair chat API. One action per call; the session lives in an httpOnly
 * cookie. retry: 0 because a retried "Submit" could arrive twice (the server
 * also refuses a second submit, but a retry would still show an error).
 */
const supportChatService = {
  send: (action) => api.post('/api/v1/support/chat', { action }, { retry: 0, timeout: 20000 }),
};

export default supportChatService;
