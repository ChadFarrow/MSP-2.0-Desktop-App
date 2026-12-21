// Link the feed in the editor to its copy on MSP with an edit token (the Save modal's
// "Link Credentials"). It reads only: what the editor holds goes to MSP when the person
// uploads it, because the editor can be older than the feed on MSP, or a different feed.
import { apiFetch } from './api';
import { buildHostedUrl, type HostedFeedInfo } from './hostedFeed';
import { isUuidGuid } from './feedChecks';
import { fetchCatalogFeedXml, sameGuid } from './publisherControl';
import { parseRssFeed } from './xmlParser';

/** Ask whether an edit token is right for a feed, and whether that feed is a draft. Throws when it is not. */
async function checkEditToken(feedId: string, editToken: string): Promise<{ isDraft?: boolean }> {
  const response = await apiFetch(`/api/hosted/${feedId}`, { method: 'PATCH', headers: { 'X-Edit-Token': editToken } });
  if (response.ok) return response.json();
  // The server checks the token before it asks for the identity to link, so a 400 means
  // that the token is right. The draft state is then unknown.
  if (response.status === 400) return {};
  const { error } = await response.json().catch(() => ({}));
  throw new Error(error || 'Failed to check the edit token');
}

/** The record to save for `currentGuid`. Throws a message for the person when the token or the feed is not right. */
export async function linkHostedFeed(typedId: string, editToken: string, currentGuid: string): Promise<HostedFeedInfo> {
  const feedId = typedId.trim().replace(/\.xml$/i, '');
  // The server answers 400 to such an id too, before it looks at the token.
  if (!isUuidGuid(feedId)) throw new Error('This Feed ID is not valid. It is the last part of the feed URL, without ".xml".');
  const { isDraft } = await checkEditToken(feedId, editToken);

  // An old MSP feed can have a feed id that is not its GUID, so ask the feed itself. A
  // record saved under another feed's GUID would send this one's content over it.
  if (!sameGuid(feedId, currentGuid)) {
    const live = parseRssFeed(await fetchCatalogFeedXml(buildHostedUrl(feedId)));
    if (!sameGuid(live.podcastGuid, currentGuid)) {
      throw new Error(`This token is for another feed${live.title ? `, "${live.title}"` : ''}. Use Import & Link to open it.`);
    }
  }

  return { feedId, editToken, createdAt: Date.now(), lastUpdated: Date.now(), ...(isDraft && { isDraft: true }) };
}
