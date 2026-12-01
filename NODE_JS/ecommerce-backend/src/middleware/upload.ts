import multer from 'multer';
import { env } from '../config/env.js';

/**
 * Uploads are kept in memory, so they can be inspected (magic bytes) and re-encoded before anything touches the disk.
 * The size and count limits stop a single request from exhausting memory.
 * The client's file name and Content-Type are NOT trusted. The file contents are checked in the service.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
    files: 5,
    fields: 10,
  },
});

export const uploadProductImages = upload.array('images', 5);
export const uploadAvatar = upload.single('avatar');
