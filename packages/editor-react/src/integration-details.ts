import { createContext, useContext } from 'react';

/** Presentation only. Roles and access to imported records do not depend on this preference. */
export const IntegrationDetailsContext = createContext(false);
export const useIntegrationDetails = (): boolean => useContext(IntegrationDetailsContext);

export { authorLabel, integrationLabel } from './integration-labels.ts';
