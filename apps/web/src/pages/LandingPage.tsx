import React, { Suspense, lazy } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, ArrowRight, ChevronDown } from 'lucide-react';
import { RideSearchPanel, SearchPanelParams } from '../features/search/RideSearchPanel';
import { SeparationBanner } from '../features/safety/SeparationBanner';
import { PopularRoutesGrid } from '../features/search/PopularRoutesGrid';
import { HowItWorksSection } from '../features/how-it-works/HowItWorksSection';
import { TrustCharterSection } from '../features/safety/TrustCharterSection';
import { Button } from '../components/common/Button';
import { useAuth } from '../features/auth/AuthContext';

const Corridor3DShowcase = lazy(() =>
  import('../components/home/Corridor3DShowcase').then((m) => ({
    default: m.Corridor3DShowcase,
  })),
);

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const handleSearch = (params: SearchPanelParams) => {
    const searchParams = new URLSearchParams();
    if (params.origin) searchParams.set('origin', params.origin);
    if (params.destination) searchParams.set('destination', params.destination);
    if (params.date) searchParams.set('date', params.date);
    if (params.seats) searchParams.set('seats', params.seats.toString());
    if (params.originLat !== undefined) searchParams.set('originLat', params.originLat.toString());
    if (params.originLon !== undefined) searchParams.set('originLon', params.originLon.toString());
    if (params.destLat !== undefined) searchParams.set('destLat', params.destLat.toString());
    if (params.destLon !== undefined) searchParams.set('destLon', params.destLon.toString());

    navigate(`/rides?${searchParams.toString()}`);
  };

  const handleSelectRoute = (origin: string, destination: string) => {
    const searchParams = new URLSearchParams({
      origin,
      destination,
      seats: '1',
    });
    navigate(`/rides?${searchParams.toString()}`);
  };

  return (
    <div>
      {/* Full-Screen Edge-to-Edge Hero with Integrated 3D Route Map */}
      <section
        id="hero"
        style={{
          minHeight: 'calc(100svh - 64px)',
          display: 'flex',
          flexDirection: 'column',
          background: 'linear-gradient(155deg, #1e3a8a 0%, #2563eb 52%, #1d4ed8 100%)',
          borderRadius: '0 0 32px 32px',
          paddingTop: '46px',
          boxShadow: '0 22px 55px rgba(30, 58, 138, 0.22)',
          position: 'relative',
          overflow: 'visible',
        }}
      >
        <div className="container" style={{ position: 'relative', zIndex: 30 }}>
          <div className="hero-header" style={{ marginBottom: '26px' }}>
            <h1
              className="hero-title"
              style={{ color: '#ffffff', marginBottom: '8px' }}
            >
              Going the Same Way? <span className="hero-title-line2">Ride Together.</span>
            </h1>
            <p
              className="hero-lead"
              style={{ color: '#dbeafe', marginBottom: '0' }}
            >
              Share rides and fuel costs with verified VIT Chennai students and faculty.
            </p>
          </div>

          {/* Prominent Ride Search Panel (high z-index so autocomplete dropdowns float over 3D map) */}
          <div style={{ position: 'relative', zIndex: 35 }}>
            <RideSearchPanel
              onSearch={handleSearch}
              onOfferRide={() => navigate('/offer-ride')}
            />
          </div>
        </div>

        {/* 3D Animated VIT Chennai -> Kelambakkam -> Tambaram -> Airport Map */}
        <div
          className="hero-scene"
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            minHeight: '320px',
            overflow: 'hidden',
            borderRadius: '0 0 32px 32px',
            position: 'relative',
          }}
        >
          <Suspense fallback={<div style={{ flex: 1, minHeight: '320px' }} />}>
            <Corridor3DShowcase variant="hero" onSelectRoute={handleSelectRoute} />
          </Suspense>

          {/* Subtle Scroll-to-Explore Indicator (hidden on mobile where BottomNav sits) */}
          <button
            type="button"
            className="hero-scroll-pill"
            onClick={() =>
              window.scrollTo({
                top: window.innerHeight - 64,
                behavior: 'smooth',
              })
            }
            aria-label="Scroll to explore more"
            style={{
              position: 'absolute',
              bottom: '12px',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 10,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '5px 12px',
              borderRadius: '999px',
              border: '1px solid rgba(255, 255, 255, 0.22)',
              backgroundColor: 'rgba(15, 23, 42, 0.34)',
              backdropFilter: 'blur(6px)',
              color: '#e2e8f0',
              fontSize: '0.74rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <span>Scroll to explore</span>
            <ChevronDown size={14} />
          </button>
        </div>
      </section>

      {/* Student & Faculty Separation Section */}
      <SeparationBanner />

      {/* Popular Campus Corridors */}
      <PopularRoutesGrid onSelectRoute={handleSelectRoute} />

      {/* How Carpooling Works (Tabbed Passenger / Driver) */}
      <HowItWorksSection />

      {/* Trust & Safety Charter */}
      <TrustCharterSection />

      {/* Action Banner */}
      <section className="section-padding" style={{ backgroundColor: '#ffffff', textAlign: 'center' }}>
        <div className="container" style={{ maxWidth: '680px' }}>
          <h2 style={{ fontSize: '1.75rem', marginBottom: '12px' }}>
            Safer, Greener Commutes for VIT Chennai
          </h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '24px', fontSize: '0.95rem' }}>
            {user
              ? 'You are signed in. Jump straight to your dashboard, browse live rides, or offer a seat.'
              : 'Connect with daily commuters traveling between campus and Chennai transit hubs. Sign in with your official VIT email to get started.'}
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
            {user ? (
              <Button
                variant="primary"
                size="lg"
                onClick={() => navigate('/dashboard')}
                leftIcon={<ShieldCheck size={18} />}
                id="cta-dashboard-btn"
              >
                Go to Dashboard
              </Button>
            ) : (
              <Button
                variant="primary"
                size="lg"
                onClick={() => navigate('/auth')}
                leftIcon={<ShieldCheck size={18} />}
                id="cta-join-btn"
              >
                Sign In / Sign Up
              </Button>
            )}
            <Button
              variant="outline"
              size="lg"
              onClick={() => navigate('/offer-ride')}
              rightIcon={<ArrowRight size={18} />}
              id="cta-offer-btn"
            >
              Offer a Ride
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
};
