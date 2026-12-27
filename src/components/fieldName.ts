import { createContext } from 'react';

/**
 * The id of the element that holds the visible name of a field. FieldLabel and
 * Toggle provide it, so that the InfoIcon beside the name can say which field
 * it explains ("Info: Album Title") without a prop at each call site.
 */
export const FieldNameContext = createContext<string | undefined>(undefined);
