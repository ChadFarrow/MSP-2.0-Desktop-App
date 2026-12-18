/**
 * fetch() for MSP's own /api. The web app has its API on the same origin, so
 * this is fetch. The Desktop App has no same-origin /api and keeps its own copy
 * of this file, which sends the request to the MSP server instead. A new /api
 * call that goes through here works there with no port of the caller.
 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, init);
}
