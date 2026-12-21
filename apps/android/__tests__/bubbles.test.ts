import * as api from '../src/api';
import { nativePush } from '../src/push';
import { loadBubble } from '../src/features/chat/bubbles';

jest.mock('../src/api', () => ({
  user: jest.fn(),
  restore: jest.fn(),
  authenticated: jest.fn(),
}));
jest.mock('../src/push', () => ({
  nativePush: { bubbleEnabled: jest.fn() },
}));

const account = { id: 'ME', displayName: 'Me', email: 'me@example.test' };
const enabled = jest.mocked(nativePush!.bubbleEnabled);
const request = jest.mocked(api.authenticated);
const conversation = { id: 'CHAT', type: 'direct' };

beforeEach(() => {
  jest.resetAllMocks();
  enabled.mockResolvedValue(true);
  jest.mocked(api.user).mockReturnValue(account);
  request.mockResolvedValue({ conversation });
});

test('bubble restores a cold session and loads the requested conversation', async () => {
  jest.mocked(api.user).mockReturnValueOnce(undefined);
  jest.mocked(api.restore).mockResolvedValue({ user: account } as api.Session);
  await expect(loadBubble('me', 'chat')).resolves.toEqual({
    user: account,
    conversation,
  });
  expect(request).toHaveBeenCalledWith('/conversations/chat');
});

test('a disabled bubble cannot restore or read chat history', async () => {
  enabled.mockResolvedValue(false);
  await expect(loadBubble('me', 'chat')).resolves.toBeUndefined();
  expect(api.restore).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

test('a shortcut for a different user cannot request the conversation', async () => {
  await expect(loadBubble('other', 'chat')).resolves.toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

test('discard a response when disabled or signed out while loading', async () => {
  enabled.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(loadBubble('me', 'chat')).resolves.toBeUndefined();
  jest
    .mocked(api.user)
    .mockReturnValueOnce(account)
    .mockReturnValueOnce(undefined);
  await expect(loadBubble('me', 'chat')).resolves.toBeUndefined();
});

test('an unrelated or private cloud conversation is never opened in a bubble', async () => {
  request.mockResolvedValueOnce({
    conversation: { id: 'other', type: 'direct' },
  });
  await expect(loadBubble('me', 'chat')).resolves.toBeUndefined();
  request.mockResolvedValueOnce({ conversation: { id: 'chat', type: 'self' } });
  await expect(loadBubble('me', 'chat')).resolves.toBeUndefined();
});
