const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;

export function normalizePrivateImagePath(value) {
  const path = String(value || '');
  if (!path || path.length > 500 || path.startsWith('/') || path.includes('\\') ||
      path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Caminho de imagem inválido.');
  }

  const parts = path.split('/');
  if (parts[0] === 'avatars' && parts.length === 2 &&
      /^[A-Za-z0-9_-]{1,200}\.jpg$/.test(parts[1])) {
    return { path, kind: 'avatar', ownerId: parts[1].slice(0, -4) };
  }

  if (parts[0] === 'chat-images' && parts.length === 4 &&
      SAFE_ID.test(parts[1]) && SAFE_ID.test(parts[2])) {
    const match = /^([A-Za-z0-9_-]{1,200})\.(jpg|jpeg|png|webp|gif)$/.exec(parts[3]);
    if (match && IMAGE_EXTENSIONS.has(match[2])) {
      return { path, kind: 'chat-image', conversationId: parts[1], ownerId: parts[2] };
    }
  }

  throw new Error('Caminho de imagem inválido.');
}

export function normalizeImageUploadRequest(body, uid) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Informe os dados do upload.');
  }
  if (!SAFE_ID.test(String(uid || ''))) {
    throw new Error('A conta não pode enviar imagens.');
  }

  if (body.kind === 'avatar') {
    return {
      path: `avatars/${uid}.jpg`,
      contentType: 'image/jpeg',
      upsert: true
    };
  }

  if (body.kind !== 'chat-image' || !SAFE_ID.test(String(body.conversationId || '')) ||
      !SAFE_ID.test(String(body.imageId || ''))) {
    throw new Error('Informe dados válidos para enviar a imagem.');
  }

  const extension = String(body.extension || '').toLowerCase();
  const contentType = String(body.contentType || '').toLowerCase();
  const allowedTypes = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif'
  };
  if (!IMAGE_EXTENSIONS.has(extension) || allowedTypes[extension] !== contentType) {
    throw new Error('Formato de imagem não permitido.');
  }

  return {
    path: `chat-images/${body.conversationId}/${uid}/${body.imageId}.${extension}`,
    contentType,
    upsert: false
  };
}
