import { copyToClipboard } from '../../utils/xmlGenerator';

/** Copy, and return the message for the person. copyToClipboard() returns false when it fails. */
export async function copyMessage(text: string, copied: string): Promise<{ type: 'success' | 'error'; text: string }> {
  return await copyToClipboard(text) ? { type: 'success', text: copied } : { type: 'error', text: 'Failed to copy' };
}
