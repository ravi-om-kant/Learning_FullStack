import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../lib/http.js';
import { parseOrThrow, uuidParam } from '../../lib/validation.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { uploadAvatar } from '../../middleware/upload.js';
import * as addresses from '../addresses/addresses.service.js';
import * as wishlist from '../wishlist/wishlist.service.js';
import { getAccount } from '../auth/auth.service.js';
import { updateProfile, setAvatar } from '../users/users.service.js';

/**
 * Account endpoints for the signed-in customer: profile, addresses, wishlist.
 * Every route is protected explicitly. Addresses and wishlist routes are defined here to keep the account area in one place.
 */

const protect = (permission: 'profile:read:own' | 'profile:write:own' | 'address:manage:own' | 'wishlist:manage:own') =>
  [authenticate, requirePermission(permission)] as const;

const profilePatch = z.strictObject({ name: z.string().trim().min(2).max(80) });

const addressBody = z.strictObject({
  label: z.string().trim().min(1).max(40).optional(),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'use international format, for example +14155550123'),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().min(3).max(20),
  country: z.string().trim().regex(/^[A-Z]{2}$/, 'use a 2-letter ISO country code, for example IN or US'),
  isDefault: z.boolean().optional(),
});

const addressPatch = addressBody.partial();

export const accountRouter = Router();

// ----- Profile -----

accountRouter.get('/users/me', ...protect('profile:read:own'), async (req, res) => {
  res.json({ data: await getAccount(requireAuth(req).userId) });
});

accountRouter.patch('/users/me', ...protect('profile:write:own'), async (req, res) => {
  const body = parseOrThrow(profilePatch, req.body);
  res.json({ data: await updateProfile(requireAuth(req).userId, body) });
});

accountRouter.post('/users/me/avatar', ...protect('profile:write:own'), uploadAvatar, async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Attach the image in the "avatar" field' } });
    return;
  }
  res.status(201).json({ data: await setAvatar(requireAuth(req).userId, req.file) });
});

// ----- Addresses -----

accountRouter.get('/addresses', ...protect('address:manage:own'), async (req, res) => {
  res.json({ data: await addresses.listAddresses(requireAuth(req).userId) });
});

accountRouter.post('/addresses', ...protect('address:manage:own'), async (req, res) => {
  const body = parseOrThrow(addressBody, req.body);
  res.status(201).json({ data: await addresses.createAddress(requireAuth(req).userId, body) });
});

accountRouter.patch('/addresses/:id', ...protect('address:manage:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  const body = parseOrThrow(addressPatch, req.body);
  res.json({ data: await addresses.updateAddress(requireAuth(req).userId, id, body) });
});

accountRouter.delete('/addresses/:id', ...protect('address:manage:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.json({ data: await addresses.deleteAddress(requireAuth(req).userId, id) });
});

accountRouter.post('/addresses/:id/default', ...protect('address:manage:own'), async (req, res) => {
  const id = parseOrThrow(uuidParam, req.params.id);
  res.json({ data: await addresses.setDefaultAddress(requireAuth(req).userId, id) });
});

// ----- Wishlist -----

accountRouter.get('/wishlist', ...protect('wishlist:manage:own'), async (req, res) => {
  res.json({ data: await wishlist.listWishlist(requireAuth(req).userId) });
});

accountRouter.put('/wishlist/:productId', ...protect('wishlist:manage:own'), async (req, res) => {
  const productId = parseOrThrow(uuidParam, req.params.productId);
  res.json({ data: await wishlist.addToWishlist(requireAuth(req).userId, productId) });
});

accountRouter.delete('/wishlist/:productId', ...protect('wishlist:manage:own'), async (req, res) => {
  const productId = parseOrThrow(uuidParam, req.params.productId);
  res.json({ data: await wishlist.removeFromWishlist(requireAuth(req).userId, productId) });
});
