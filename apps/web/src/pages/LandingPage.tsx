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
      {/* Hero Section */}
      <section className="hero-section" id="hero">
        <div className="container">
          <div className="hero-header">
            <div className="hero-kicker-badge">
              <Sparkles size={13} />
              <span>Campus Carpool &bull; VIT Chennai</span>
            </div>
            <h1 className="hero-title">
              Going the Same Way? Ride Together.
            </h1>
            <p className="hero-lead">
              Connect with VIT Chennai students and faculty travelling along your route. Share fuel costs, find commute companions and make every journey easier.
            </p>
          </div>

          {/* Prominent Ride Search Panel */}
          <RideSearchPanel
            onSearch={handleSearch}
            onOfferRide={() => navigate('/offer-ride')}
          />

          {/* Trust Invariants Strip */}
          <div className="trust-strip">
            <div className="trust-item">
              <ShieldCheck size={14} style={{ color: 'var(--color-brand-600)' }} />
              <span>Separate Student &amp; Faculty Communities</span>
            </div>
            <div className="trust-item">
              <GraduationCap size={14} style={{ color: 'var(--color-brand-600)' }} />
              <span>Institutional Email Authentication</span>
            </div>
            <div className="trust-item">
              <Car size={14} style={{ color: 'var(--color-brand-600)' }} />
              <span>Driver-Approved Bookings</span>
            </div>
            <div className="trust-item">
              <CheckCircle2 size={14} style={{ color: 'var(--color-brand-600)' }} />
              <span>Direct Fuel Cost Sharing</span>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive 3D Campus Corridor Map (Lazy-loaded) */}
      <Suspense fallback={null}>
        <Corridor3DShowcase onSelectRoute={handleSelectRoute} />
      </Suspense>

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
