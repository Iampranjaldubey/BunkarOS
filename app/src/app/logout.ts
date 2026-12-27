import { createContext, useContext } from 'react';

/** #27: the logout request of app/LogoutGuard.tsx (it warns when this login has unsent entries on this device). */
export const RequestLogout = createContext<() => void>(() => undefined);
/** #27: log out through the guard (side menu, "More", Settings). */
export const useRequestLogout = () => useContext(RequestLogout);
