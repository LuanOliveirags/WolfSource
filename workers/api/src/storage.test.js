import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeImageUploadRequest,
  normalizePrivateImagePath
} from './storage.js';
import worker from './index.js';

test('builds scoped storage paths for avatars and chat image uploads', () => {
  assert.deepEqual(normalizeImageUploadRequest({ kind: 'avatar' }, 'user-123'), {
    path: 'avatars/user-123.jpg',
    contentType: 'image/jpeg',
    upsert: true
  });
  assert.deepEqual(normalizeImageUploadRequest({
    kind: 'chat-image',
    conversationId: 'user-1__user-2',
    imageId: '123-abc',
    extension: 'png',
    contentType: 'image/png'
  }, 'user-1'), {
    path: 'chat-images/user-1__user-2/user-1/123-abc.png',
    contentType: 'image/png',
    upsert: false
  });
});

test('rejects unsafe paths and unsupported image formats', () => {
  assert.throws(() => normalizePrivateImagePath('chat-images/../private/user-1/a.png'));
  assert.throws(() => normalizePrivateImagePath('avatars/user-1.png'));
  assert.throws(() => normalizeImageUploadRequest({
    kind: 'chat-image',
    conversationId: 'user-1__user-2',
    imageId: '123-abc',
    extension: 'svg',
    contentType: 'image/svg+xml'
  }, 'user-1'));
});

test('requires a Firebase session for private image upload and read routes', async () => {
  for (const path of ['/api/storage/upload-url', '/api/storage/read-urls']) {
    const response = await worker.fetch(new Request(`https://worker.test${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }), {});
    assert.equal(response.status, 401);
  }
});
