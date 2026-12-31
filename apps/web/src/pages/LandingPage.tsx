import React, { Suspense, lazy } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, GraduationCap, Car, Sparkles, ArrowRight, CheckCircle2 } from 'lucide-react';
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
      {/* Hero Section with Integrated 3D Route Map */}
      <section
        id="hero"
        style={{
          padding: '12px 12px 24px',
          backgroundColor: '#ffffff',
        }}
      >
        <div
          style={{
            background: 'linear-gradient(155deg, #1e3a8a 0%, #2563eb 52%, #1d4ed8 100%)',
            borderRadius: '28px',
            paddingTop: '40px',
            paddingBottom: '18px',
            boxShadow: '0 24px 60px rgba(30, 58, 138, 0.22)',
            position: 'relative',
            overflow: 'visible',
          }}
        >
          <div className="container" style={{ position: 'relative', zIndex: 30 }}>
            <div className="hero-header" style={{ marginBottom: '26px' }}>
              <div
                className="hero-kicker-badge"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  borderColor: 'rgba(255, 255, 255, 0.28)',
                  color: '#ffffff',
                }}
              >
                <Sparkles size={13} />
                <span>Campus Carpool &bull; VIT Chennai</span>
              </div>
              <h1
                className="hero-title"
                style={{ color: '#ffffff' }}
              >
                Going the Same Way? Ride Together.
              </h1>
              <p
                className="hero-lead"
                style={{ color: '#dbeafe' }}
              >
                Connect with VIT Chennai students and faculty travelling along your route. Share fuel costs, find commute companions and make every journey easier.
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
          <div style={{ overflow: 'hidden', borderBottomLeftRadius: '28px', borderBottomRightRadius: '28px' }}>
            <Suspense fallback={<div style={{ height: '240px' }} />}>
              <Corridor3DShowcase variant="hero" onSelectRoute={handleSelectRoute} />
            </Suspense>

            {/* Trust Invariants Strip inside bottom of hero */}
            <div className="container" style={{ paddingBottom: '8px', position: 'relative', zIndex: 5 }}>
              <div
                className="trust-strip"
                style={{
                  marginTop: '4px',
                  backgroundColor: 'rgba(15, 23, 42, 0.26)',
                  border: '1px solid rgba(255, 255, 255, 0.16)',
                  borderRadius: '14px',
                  padding: '10px 14px',
                  color: '#e2e8f0',
                }}
              >
                <div className="trust-item" style={{ color: '#f1f5f9' }}>
                  <ShieldCheck size={14} style={{ color: '#93c5fd' }} />
                  <span>Separate Student &amp; Faculty Communities</span>
                </div>
                <div className="trust-item" style={{ color: '#f1f5f9' }}>
                  <GraduationCap size={14} style={{ color: '#93c5fd' }} />
                  <span>Institutional Email Authentication</span>
                </div>
                <div className="trust-item" style={{ color: '#f1f5f9' }}>
                  <Car size={14} style={{ color: '#93c5fd' }} />
                  <span>Driver-Approved Bookings</span>
                </div>
                <div className="trust-item" style={{ color: '#f1f5f9' }}>
                  <CheckCircle2 size={14} style={{ color: '#93c5fd' }} />
                  <span>Direct Fuel Cost Sharing</span>
                </div>
              </div>
            </div>
          </div>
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
