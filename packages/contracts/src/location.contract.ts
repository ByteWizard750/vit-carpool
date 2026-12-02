import { z } from 'zod';

/**
 * Standard location suggestion returned by the autocomplete provider.
 */
export const LocationSuggestionSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(1, 'Location name is required'),
  address: z.string().trim().min(1, 'Location address is required'),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  category: z.string().optional(),
});

export type LocationSuggestionDto = z.infer<typeof LocationSuggestionSchema>;

/**
 * Query schema for location autocomplete requests.
 */
export const LocationAutocompleteQuerySchema = z
  .object({
    q: z
      .string()
      .trim()
      .min(2, 'Query must be at least 2 characters')
      .max(100, 'Query cannot exceed 100 characters'),
    limit: z.coerce.number().int().min(1).max(10).default(5),
  })
  .strict();

export type LocationAutocompleteQueryDto = z.infer<typeof LocationAutocompleteQuerySchema>;

/**
 * Autocomplete response container.
 */
export const LocationAutocompleteResponseSchema = z.object({
  suggestions: z.array(LocationSuggestionSchema),
});

export type LocationAutocompleteResponseDto = z.infer<
  typeof LocationAutocompleteResponseSchema
>;

/**
 * Validates that origin and destination are neither identical text nor within 250m of each other.
 */
export function areOriginAndDestinationDistinct(
  origin: string,
  originLat: number | null | undefined,
  originLon: number | null | undefined,
  destination: string,
  destLat: number | null | undefined,
  destLon: number | null | undefined,
): boolean {
  const normA = origin.trim().toLowerCase();
  const normB = destination.trim().toLowerCase();
  if (normA && normB && normA === normB) return false;

  if (
    originLat !== undefined &&
    originLat !== null &&
    originLon !== undefined &&
    originLon !== null &&
    destLat !== undefined &&
    destLat !== null &&
    destLon !== undefined &&
    destLon !== null
  ) {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(destLat - originLat);
    const dLon = toRad(destLon - originLon);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(originLat)) * Math.cos(toRad(destLat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const km = 6371 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
    if (km < 0.25) return false;
  }

  return true;
}
