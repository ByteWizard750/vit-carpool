import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, AUTH_UNAUTHORIZED_EVENT } from './features/auth/AuthContext';
import { EventsProvider } from './features/events/EventsContext';
import { App } from './App';
import './index.css';

// Global fetch interceptor to catch 401 Unauthorized responses across the application
const originalFetch = window.fetch;
window.fetch = async (...args) => {
  const response = await originalFetch(...args);
  if (response.status === 401) {
    const rawUrl =
      typeof args[0] === 'string'
        ? args[0]
        : args[0] instanceof URL
        ? args[0].href
        : (args[0] as Request)?.url || '';
    const isSameOriginApi = rawUrl.startsWith('/api/') || rawUrl.includes(`${window.location.origin}/api/`);
    // Only treat 401 from authenticated campus API routes as campus session expiry
    if (
      isSameOriginApi &&
      !rawUrl.includes('/api/auth/') &&
      !rawUrl.includes('/api/admin/')
    ) {
      window.dispatchEvent(new CustomEvent(AUTH_UNAUTHORIZED_EVENT));
    }
  }
  return response;
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      refetchOnWindowFocus: true,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <EventsProvider>
          <App />
        </EventsProvider>
      </AuthProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
