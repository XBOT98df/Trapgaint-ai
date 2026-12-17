import type { NormalizedProviderListResponse } from "@trapgaint-ai/session-ui/context"

export const pulseID = "trapgaint-pulse"

export function preferredModel(catalog: NormalizedProviderListResponse) {
  const providerID = catalog.preferred?.providerID ?? pulseID
  const modelID = catalog.preferred?.modelID ?? catalog.default[providerID]
  if (modelID && catalog.connected.includes(providerID) && catalog.all.get(providerID)?.models[modelID])
    return { providerID, modelID }
}

const emptyProviderCatalog: NormalizedProviderListResponse = { all: new Map(), connected: [], default: {} }

type DirectoryCatalog = {
  ready: boolean
  providers: NormalizedProviderListResponse
}

type ProviderCatalogInput =
  | {
      explicit: true
      directory?: string
      catalog?: DirectoryCatalog
    }
  | {
      explicit: false
      directory?: string
      catalog?: DirectoryCatalog
      global: NormalizedProviderListResponse
    }

export function selectProviderCatalog(input: ProviderCatalogInput) {
  if (input.directory && input.catalog?.ready) return input.catalog.providers
  if (input.explicit) return emptyProviderCatalog
  return input.global
}
