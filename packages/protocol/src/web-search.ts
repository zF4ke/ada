export type WebSearchState = { provider: 'serper'; configured: boolean; error?: string };
export type WebSearchResult = { title: string; url: string; snippet: string };
export type WebSearchResponse = { provider: 'serper'; query: string; retrievedAt: string; results: WebSearchResult[]; credits: number | null; cost: null; evidence: 'search leads' };
