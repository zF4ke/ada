export type WebSearchState = { provider: 'serper'; configured: boolean; error?: string };
export type WebSearchResult = { title: string; url: string; snippet: string };
export type WebSearchEvidence = { evidence: 'indexed excerpts'; sourceStatus: { origin: 'provider-index'; directlyRead: false; complete: false; freshness: 'unverified'; authority: 'unclassified'; coverage: 'not-exhaustive' }; guidance: string };
export type WebSearchResponse = { provider: 'serper'; query: string; retrievedAt: string; results: WebSearchResult[]; credits: number | null; cost: null } & WebSearchEvidence;
