import React, { useState } from 'react';
import { MapPin, Navigation, Calendar, Users, Search, ArrowRightLeft } from 'lucide-react';
import { Button } from '../../components/common/Button';
import { LocationAutocomplete } from '../../components/common/LocationAutocomplete';
import { areLocationsSame } from '../../components/common/chennai-landmarks.data';
import { LocationSuggestionDto } from '@vit-carpool/contracts';
import { getLocalTodayDate } from '../../utils/date';

export interface SearchPanelParams {
  origin: string;
  destination: string;
  date: string;
  seats: number;
  originLat?: number;
  originLon?: number;
  destLat?: number;
  destLon?: number;
}

interface RideSearchPanelProps {
  onSearch: (params: SearchPanelParams) => void;
  onOfferRide: () => void;
}

export const RideSearchPanel: React.FC<RideSearchPanelProps> = ({ onSearch, onOfferRide }) => {
  const todayStr = getLocalTodayDate();
  const [origin, setOrigin] = useState('');
  const [originLocation, setOriginLocation] = useState<LocationSuggestionDto | null>(null);

  const [destination, setDestination] = useState('');
  const [destLocation, setDestLocation] = useState<LocationSuggestionDto | null>(null);

  const [date, setDate] = useState(todayStr);
  const [seats, setSeats] = useState(1);
  const [originError, setOriginError] = useState<string | null>(null);
  const [destError, setDestError] = useState<string | null>(null);

  const handleSwap = () => {
    const tempText = origin;
    const tempLoc = originLocation;
    setOrigin(destination);
    setOriginLocation(destLocation);
    setDestination(tempText);
    setDestLocation(tempLoc);
    setOriginError(null);
    setDestError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let hasError = false;
    if (origin.trim() && !originLocation) {
      setOriginError('Please pick a location from the list or tap GPS.');
      hasError = true;
    }
    if (destination.trim() && !destLocation) {
      setDestError('Please pick a location from the list.');
      hasError = true;
    } else if (areLocationsSame(origin, originLocation, destination, destLocation)) {
      setDestError('Leaving from and going to cannot be the same location.');
      hasError = true;
    }
    if (hasError) return;

    onSearch({
      origin,
      destination,
      date,
      seats,
      originLat: originLocation?.latitude,
      originLon: originLocation?.longitude,
      destLat: destLocation?.latitude,
      destLon: destLocation?.longitude,
    });
  };

  return (
    <section className="search-widget-container" id="search" aria-label="Search Rides Panel">
      <form onSubmit={handleSubmit} noValidate className="search-box-card" style={{ overflow: 'visible' }}>
        <div className="search-segments-grid" style={{ overflow: 'visible' }}>
          {/* Origin Segment */}
          <div className="search-segment search-segment-origin" style={{ position: 'relative', overflow: 'visible' }}>
            <span className="search-segment-label">
              <MapPin size={12} style={{ color: '#2563eb' }} />
              Leaving From
            </span>
            <LocationAutocomplete
              id="search-origin"
              value={origin}
              onChange={(val, loc) => {
                setOrigin(val);
                setOriginLocation(loc || null);
                setOriginError(null);
              }}
              selectedLocation={originLocation}
              placeholder="e.g. Vandalur, Tambaram, Velachery..."
              requireSelection
              errorMessage={originError}
              inputClassName="search-segment-input"
            />
          </div>

          {/* Mobile Compact Round Swap Button (between Leaving From & Going To) */}
          <button
            type="button"
            className="mobile-swap-btn"
            onClick={handleSwap}
            aria-label="Swap origin and destination"
            title="Swap origin and destination"
          >
            <ArrowRightLeft size={14} style={{ transform: 'rotate(90deg)' }} />
          </button>

          {/* Destination Segment */}
          <div className="search-segment search-segment-destination" style={{ position: 'relative', overflow: 'visible' }}>
            <span className="search-segment-label">
              <Navigation size={12} style={{ color: '#16a34a' }} />
              Going To
            </span>
            <LocationAutocomplete
              id="search-destination"
              value={destination}
              onChange={(val, loc) => {
                setDestination(val);
                setDestLocation(loc || null);
                setDestError(null);
              }}
              selectedLocation={destLocation}
              placeholder="e.g. VIT Chennai Campus..."
              allowCurrentLocation={false}
              requireSelection
              errorMessage={destError}
              inputClassName="search-segment-input"
            />
          </div>

          {/* Date Segment */}
          <div className="search-segment">
            <span className="search-segment-label">
              <Calendar size={12} style={{ color: '#64748b' }} />
              Travel Date
            </span>
            <input
              type="date"
              className="search-segment-input"
              value={date}
              min={todayStr}
              onChange={(e) => setDate(e.target.value)}
              required
              id="search-date"
            />
          </div>

          {/* Passengers Segment */}
          <div className="search-segment">
            <span className="search-segment-label">
              <Users size={12} style={{ color: '#64748b' }} />
              Seats
            </span>
            <select
              className="search-segment-input"
              value={seats}
              onChange={(e) => setSeats(Number(e.target.value))}
              id="search-seats"
            >
              <option value={1}>1 Seat</option>
              <option value={2}>2 Seats</option>
              <option value={3}>3 Seats</option>
              <option value={4}>4 Seats</option>
            </select>
          </div>

          {/* Action Button */}
          <div className="search-segment-submit" style={{ display: 'flex', height: '100%', alignItems: 'center' }}>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              leftIcon={<Search size={18} />}
              style={{ width: '100%', height: '58px', borderRadius: '12px', fontSize: '0.95rem', fontWeight: 700 }}
              id="btn-search-rides"
            >
              Find Rides
            </Button>
          </div>
        </div>

        {/* Secondary controls strip */}
        <div
          className="search-secondary-row"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            marginTop: '12px',
            paddingTop: '10px',
            borderTop: '1px solid var(--border-light)',
            fontSize: '0.825rem',
            color: 'var(--text-muted)',
          }}
        >
          <button
            type="button"
            onClick={handleSwap}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'none',
              border: 'none',
              color: 'var(--color-brand-600)',
              fontWeight: 600,
              cursor: 'pointer',
              padding: '2px 6px',
              borderRadius: '4px',
            }}
          >
            <ArrowRightLeft size={13} />
            <span>Swap Origin & Destination</span>
          </button>

          <div className="search-drive-prompt" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span>Planning to drive?</span>
            <button
              type="button"
              onClick={onOfferRide}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--color-brand-700)',
                fontWeight: 700,
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
              id="link-offer-ride"
            >
              Offer a Ride &rarr;
            </button>
          </div>
        </div>
      </form>
    </section>
  );
};
