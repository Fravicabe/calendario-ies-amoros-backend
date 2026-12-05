import { Schema, model, type InferSchemaType } from 'mongoose';

const rateLimitSchema = new Schema({
  // Por ejemplo `login:ip:<hash>` o `login:user:<id>`.
  key: { type: String, required: true },
  count: { type: Number, required: true, default: 0, min: 0 },
  resetAt: { type: Date, required: true },
});

rateLimitSchema.index({ key: 1 }, { unique: true });
rateLimitSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

export type RateLimitFields = InferSchemaType<typeof rateLimitSchema>;
export const RateLimit = model('RateLimit', rateLimitSchema, 'rate_limits');
