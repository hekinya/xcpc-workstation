// Shared reactive signal for OJ platform metadata (`[difficulty]`, `[rating]`, `[oj]`).
// Kept separate from `store.ts` so `kit.tsx` and views can read it without circular imports.

import { computed, signal } from "nsh";
import { indexOjPlatformsMetadata, type OjPlatformMetadata } from "./difficulty";

export const ojPlatformsMetadata = signal<OjPlatformMetadata[]>([]);

export const ojPlatformsMetadataMap = computed<Map<string, OjPlatformMetadata>>(() =>
  indexOjPlatformsMetadata(ojPlatformsMetadata()),
);

export function setOjPlatformsMetadata(list: OjPlatformMetadata[]): void {
  ojPlatformsMetadata.set(list);
}
