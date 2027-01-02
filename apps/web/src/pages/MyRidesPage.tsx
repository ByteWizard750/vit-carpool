import React, { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Car,
  Users,
  Edit2,
  Trash2,
  Ticket,
  PlusCircle,
  AlertCircle,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  Phone,
  Check,
  X,
  RotateCcw,
  Sparkles,
  Info,
  MessageSquare,
  Radio,
  IndianRupee,
  Share2,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import { RouteSpine } from '../components/common/RouteSpine';
import { PageShell } from '../components/layout/PageShell';
import { PageHeader } from '../components/common/PageHeader';
import { StatusBadge } from '../components/common/StatusBadge';
import { MyTripsTabs } from '../components/navigation/MyTripsTabs';
import { useDataSync } from '../hooks/useDataSync';
import { useAuth } from '../features/auth/AuthContext';
import {
  DriverRideResponseDto,
  DriverBookingResponseDto,
} from '@vit-carpool/contracts';

type RideTab = 'UPCOMING' | 'COMPLETED' | 'CANCELLED';

export const MyRidesPage: React.FC = () => {
  const { user, token } = useAuth();
  const [searchParams] = useSearchParams();
  const deepLinkRideId = searchParams.get('rideId');
  const openRequestsParam = searchParams.get('openRequests');

  // Tab State
  const [activeTab, setActiveTab] = useState<RideTab>('UPCOMING');

  // Rides State
  const [rides, setRides] = useState<DriverRideResponseDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Cancellation Modal State
  const [rideToCancel, setRideToCancel] = useState<DriverRideResponseDto | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [driverCancelReason, setDriverCancelReason] = useState<string>('Personal emergency');
  const [driverCustomReason, setDriverCustomReason] = useState<string>('');
  const [driverAckLateCancel, setDriverAckLateCancel] = useState<boolean>(false);

  // Booking Requests Modal State for a specific ride
  const [selectedRideForRequests, setSelectedRideForRequests] = useState<DriverRideResponseDto | null>(null);
  const [rideRequests, setRideRequests] = useState<DriverBookingResponseDto[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [requestActionLoadingId, setRequestActionLoadingId] = useState<string | null>(null);
  const [requestActionMessage, setRequestActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Reject Booking Confirmation State
  const [rejectingBookingId, setRejectingBookingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');

  // Final Cab Fare Modal State
  const [fareModalRide, setFareModalRide] = useState<DriverRideResponseDto | null>(null);
  const [newFinalFare, setNewFinalFare] = useState<number | ''>('');
  const [fareRevisionReason, setFareRevisionReason] = useState<string>('');
  const [updatingFare, setUpdatingFare] = useState(false);
  const [fareModalError, setFareModalError] = useState<string | null>(null);

  // Edit Cab Booking Deadline Modal State
  const [deadlineModalRide, setDeadlineModalRide] = useState<DriverRideResponseDto | null>(null);
  const [newBookingDeadline, setNewBookingDeadline] = useState<string>('');
  const [updatingDeadline, setUpdatingDeadline] = useState(false);
  const [deadlineModalError, setDeadlineModalError] = useState<string | null>(null);

  const fetchMyRides = useCallback(async (silent = false) => {
    if (!token) return;
    if (!silent) {
      setLoading(true);
      setError(null);
    }

    try {
      const res = await fetch('/api/rides/mine', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (!res.ok) {
        if (res.status === 401) return;
        throw new Error('Could not load your rides right now. Please try again.');
      }

      const data = await res.json();
      const next = Array.isArray(data) ? data : [];
      setRides((prev) =>
        silent && JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
      );
    } catch (err: any) {
      if (!silent) {
        setError(err.message || 'Unable to retrieve your published rides.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchMyRides();
  }, [fetchMyRides]);

  // Real-time synchronization
  useDataSync(() => {
    fetchMyRides(true);
  }, 7000);

  const handleShareWhatsApp = (ride: DriverRideResponseDto) => {
    const dateStr = new Date(ride.departureTime).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    const timeStr = new Date(ride.departureTime).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const shareUrl = `${window.location.origin}/rides?rideId=${ride.id}`;
    const modeLabel = ride.rideType === 'CAB_SHARE' ? '🚕 Shared Cab' : '🚗 VIT Carpool Ride';
    const perSeatCost =
      ride.rideType === 'CAB_SHARE' && ride.cabShare
        ? Math.ceil((ride.cabShare.finalTotalFare ?? ride.cabShare.estimatedTotalFare) / Math.max(1, ride.cabShare.totalCapacity))
        : ride.costPerSeat;
    const text = `${modeLabel}\n${ride.origin} → ${ride.destination}\n📅 ${dateStr} at ${timeStr}\n💺 ${ride.availableSeats} seat${ride.availableSeats === 1 ? '' : 's'} left | ~₹${perSeatCost}/seat\n\nJoin here: ${shareUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  // Fetch booking requests for selected ride
  const fetchRideRequests = useCallback(async (rideId: string) => {
    if (!token) return;
    setLoadingRequests(true);
    setRequestActionMessage(null);

    try {
      const res = await fetch(`/api/bookings/driver?rideId=${rideId}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (!res.ok) {
        if (res.status === 401) return;
        throw new Error('Could not load passenger requests right now. Please try again.');
      }

      const data = await res.json();
      setRideRequests(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setRequestActionMessage({
        type: 'error',
        text: err.message || 'Failed to load booking requests for this ride.',
      });
    } finally {
      setLoadingRequests(false);
    }
  }, [token]);

  // When a ride is selected to view requests, load its bookings
  useEffect(() => {
    if (selectedRideForRequests) {
      fetchRideRequests(selectedRideForRequests.id);
    } else {
      setRideRequests([]);
      setRequestActionMessage(null);
      setRejectingBookingId(null);
      setRejectReason('');
    }
  }, [selectedRideForRequests, fetchRideRequests]);

  // Deep-link from "Review Request" notification directly into the ride's Requests modal
  useEffect(() => {
    if (!deepLinkRideId || openRequestsParam !== '1' || rides.length === 0) return;
    const target = rides.find((r) => r.id === deepLinkRideId);
    if (target) {
      setSelectedRideForRequests(target);
    }
  }, [deepLinkRideId, openRequestsParam, rides]);

  // Handle Driver Decision: Approve Request
  const handleApproveRequest = async (bookingId: string) => {
    if (!token || !selectedRideForRequests) return;
    setRequestActionLoadingId(bookingId);
    setRequestActionMessage(null);

    try {
      const res = await fetch(`/api/bookings/${bookingId}/approve`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || 'Unable to approve this booking right now. Please try again.');
      }

      setRequestActionMessage({
        type: 'success',
        text: 'Passenger booking approved! Seats decremented atomically.',
      });

      // Synchronize both the requests list and the rides list
      await fetchRideRequests(selectedRideForRequests.id);
      await fetchMyRides();

      // Update the active ride reference in the modal
      setSelectedRideForRequests((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          availableSeats: Math.max(0, prev.availableSeats - (body.requestedSeats || 1)),
          confirmedBookingsCount: (prev.confirmedBookingsCount || 0) + 1,
          pendingBookingsCount: Math.max(0, (prev.pendingBookingsCount || 1) - 1),
        };
      });
    } catch (err: any) {
      setRequestActionMessage({
        type: 'error',
        text: err.message || 'Unable to approve booking request.',
      });
    } finally {
      setRequestActionLoadingId(null);
    }
  };

  // Handle Driver Decision: Reject Request
  const handleConfirmReject = async (bookingId: string) => {
    if (!token || !selectedRideForRequests) return;
    setRequestActionLoadingId(bookingId);
    setRequestActionMessage(null);

    try {
      const res = await fetch(`/api/bookings/${bookingId}/reject`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ reason: rejectReason.trim() || 'Declined by driver' }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || 'Unable to decline this booking right now. Please try again.');
      }

      setRequestActionMessage({
        type: 'success',
        text: 'Passenger booking request has been rejected.',
      });

      setRejectingBookingId(null);
      setRejectReason('');

      // Refresh both states
      await fetchRideRequests(selectedRideForRequests.id);
      await fetchMyRides();
    } catch (err: any) {
      setRequestActionMessage({
        type: 'error',
        text: err.message || 'Unable to reject booking request.',
      });
    } finally {
      setRequestActionLoadingId(null);
    }
  };

  // Handle Confirm Cancel Ride
  const handleConfirmCancelRide = async () => {
    if (!rideToCancel || !token) return;
    setCancelling(true);
    setCancelError(null);

    const fullReason = driverCancelReason === 'Other' ? (driverCustomReason.trim() || 'Other reason') : driverCancelReason;

    try {
      const res = await fetch(`/api/rides/${rideToCancel.id}/cancel`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ reason: fullReason }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || 'Unable to cancel this ride right now. Please try again.');
      }

      setActionSuccess(
        body?.cancellationWarning?.message ||
          `Ride from "${rideToCancel.origin}" to "${rideToCancel.destination}" has been cancelled.`,
      );
      setRideToCancel(null);
      setDriverCustomReason('');
      setDriverAckLateCancel(false);
      await fetchMyRides();
    } catch (err: any) {
      setCancelError(err.message || 'Error occurred while cancelling this ride.');
    } finally {
      setCancelling(false);
    }
  };

  // Complete Ride Action
  const [completingId, setCompletingId] = useState<string | null>(null);

  const handleCompleteRide = async (rideId: string) => {
    if (!token) return;
    setCompletingId(rideId);
    setActionSuccess(null);

    try {
      const res = await fetch(`/api/rides/${rideId}/complete`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || 'Unable to complete ride right now. Please try again.');
      }

      setActionSuccess('Ride successfully marked as completed!');
      await fetchMyRides();
      setActiveTab('COMPLETED');
    } catch (err: any) {
      setError(err.message || 'Error occurred while completing ride.');
    } finally {
      setCompletingId(null);
    }
  };

  const handleOpenFareModal = (ride: DriverRideResponseDto) => {
    setFareModalRide(ride);
    setNewFinalFare(ride.cabShare?.finalTotalFare ?? ride.cabShare?.estimatedTotalFare ?? '');
    setFareRevisionReason('');
    setFareModalError(null);
  };

  const handleUpdateCabFare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fareModalRide || !token || updatingFare) return;
    const fareNum = Number(newFinalFare);
    if (!Number.isInteger(fareNum) || fareNum < 50 || fareNum > 30000) {
      setFareModalError('Please enter a whole-rupee total fare between ₹50 and ₹30,000.');
      return;
    }
    if (!fareRevisionReason || fareRevisionReason.trim().length < 3) {
      setFareModalError('Please enter an explanation of at least 3 characters for the fare update.');
      return;
    }

    setUpdatingFare(true);
    setFareModalError(null);

    try {
      const res = await fetch(`/api/rides/${fareModalRide.id}/cab-fare`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          finalTotalFare: fareNum,
          reason: fareRevisionReason.trim(),
        }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || 'Unable to update cab fare right now. Please try again.');
      }

      setActionSuccess(`Final cab fare updated to ₹${fareNum}. Affected confirmed passengers have been notified.`);
      setFareModalRide(null);
      await fetchMyRides();
    } catch (err: any) {
      setFareModalError(err.message || 'Unable to update cab fare.');
    } finally {
      setUpdatingFare(false);
    }
  };

  const formatDeparture = (isoDate: string) => {
    try {
      const d = new Date(isoDate);
      return d.toLocaleDateString('en-IN', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return isoDate;
    }
  };

  const isEditable = (ride: DriverRideResponseDto) => {
    if (ride.status !== 'SCHEDULED') return false;
    const depTime = new Date(ride.departureTime).getTime();
    // Cannot modify within 15 minutes of departure or after departure
    return depTime > Date.now() + 15 * 60 * 1000;
  };

  const isLockNoticeApplicable = (ride: DriverRideResponseDto) => {
    if (ride.status !== 'SCHEDULED') return false;
    const depTime = new Date(ride.departureTime).getTime();
    return depTime <= Date.now() + 15 * 60 * 1000 && depTime > Date.now();
  };

  // Categorize rides into categories
  const now = Date.now();
  const upcomingRides = rides.filter(
    (r) => r.status === 'IN_PROGRESS' || (r.status === 'SCHEDULED' && new Date(r.departureTime).getTime() > now)
  );
  const completedRides = rides.filter((r) => r.status === 'COMPLETED');
  const cancelledRides = rides.filter((r) => r.status === 'CANCELLED');

  const displayedRides =
    activeTab === 'UPCOMING'
      ? upcomingRides
      : activeTab === 'COMPLETED'
      ? completedRides
      : cancelledRides;

  const totalPendingAcrossRides = rides.reduce(
    (sum, r) => sum + (r.pendingBookingsCount || 0),
    0
  );

  return (
    <PageShell width="content">
      <PageHeader
        title="Hosted Rides & Cabs"
        description="Manage your published campus commutes, review passenger seat requests, and monitor upcoming rides."
        tabs={<MyTripsTabs counts={{ driving: rides.length }} />}
        action={
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => fetchMyRides(false)}
              disabled={loading}
              style={{
                padding: '8px 12px',
                backgroundColor: '#ffffff',
                border: '1px solid var(--border-medium)',
                borderRadius: '8px',
                fontSize: '0.85rem',
                fontWeight: 600,
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
              title="Refresh rides list"
              id="btn-refresh-my-rides"
            >
              <RotateCcw size={14} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>

            <Link to="/offer-ride" style={{ textDecoration: 'none' }}>
              <Button variant="primary" size="md" leftIcon={<PlusCircle size={16} />} id="btn-offer-ride-header">
                Offer a Ride
              </Button>
            </Link>
          </div>
        }
      />

      {/* Global Success Notice */}
      {actionSuccess && (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: '#dcfce7',
            border: '1px solid #86efac',
            borderRadius: '10px',
            color: '#166534',
            fontSize: '0.875rem',
            marginBottom: '20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CheckCircle2 size={16} />
            <span>{actionSuccess}</span>
          </div>
          <button
            onClick={() => setActionSuccess(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#166534' }}
            aria-label="Dismiss notice"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Global Error Notice */}
      {error && (
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: '#fee2e2',
            border: '1px solid #fecaca',
            borderRadius: '10px',
            color: '#991b1b',
            fontSize: '0.875rem',
            marginBottom: '20px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Attention Banner for Pending Passenger Requests */}
      {totalPendingAcrossRides > 0 && (
        <div
          style={{
            padding: '16px 20px',
            backgroundColor: '#fffbeb',
            border: '1px solid #fde68a',
            borderRadius: '12px',
            marginBottom: '24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            boxShadow: '0 2px 6px rgba(245, 158, 11, 0.08)',
          }}
          id="banner-pending-requests"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                backgroundColor: '#fef3c7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#b45309',
                flexShrink: 0,
              }}
            >
              <Ticket size={18} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#92400e' }}>
                Action Required: {totalPendingAcrossRides} Pending Booking Request{totalPendingAcrossRides > 1 ? 's' : ''}
              </div>
              <div style={{ fontSize: '0.825rem', color: '#b45309' }}>
                Peers from your {user?.audience} cohort have requested seats on your upcoming rides. Review and confirm to reserve their spots.
              </div>
            </div>
          </div>

          <Link to="/bookings?tab=driver" style={{ textDecoration: 'none' }}>
            <Button
              variant="outline"
              size="sm"
              style={{
                backgroundColor: '#ffffff',
                borderColor: '#f59e0b',
                color: '#b45309',
                fontWeight: 700,
              }}
            >
              Review in Bookings
            </Button>
          </Link>
        </div>
      )}

      {/* Segmented Category Tabs */}
      <div
        className="my-rides-tablist"
        role="tablist"
        aria-label="Filter rides by status"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'UPCOMING'}
          onClick={() => setActiveTab('UPCOMING')}
          className={`my-rides-tab-btn ${activeTab === 'UPCOMING' ? 'active' : ''}`}
          id="tab-upcoming-rides"
        >
          <span className="my-rides-tab-label-full">Upcoming Rides</span>
          <span className="my-rides-tab-label-short">Upcoming</span>
          <span className="my-rides-tab-badge">
            {upcomingRides.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'COMPLETED'}
          onClick={() => setActiveTab('COMPLETED')}
          className={`my-rides-tab-btn ${activeTab === 'COMPLETED' ? 'active' : ''}`}
          id="tab-completed-rides"
        >
          <span>Completed</span>
          <span className="my-rides-tab-badge">
            {completedRides.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'CANCELLED'}
          onClick={() => setActiveTab('CANCELLED')}
          className={`my-rides-tab-btn ${activeTab === 'CANCELLED' ? 'active' : ''}`}
          id="tab-cancelled-rides"
        >
          <span>Cancelled</span>
          <span className="my-rides-tab-badge">
            {cancelledRides.length}
          </span>
        </button>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {[1, 2].map((i) => (
            <div
              key={i}
              style={{
                padding: '24px',
                backgroundColor: '#ffffff',
                borderRadius: '16px',
                border: '1px solid var(--border-light, #e2e8f0)',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div className="skeleton" style={{ width: '130px', height: '24px', borderRadius: '12px' }} />
                <div className="skeleton" style={{ width: '90px', height: '20px', borderRadius: '6px' }} />
              </div>
              <div className="skeleton" style={{ width: '75%', height: '20px', borderRadius: '4px' }} />
              <div className="skeleton" style={{ width: '40%', height: '16px', borderRadius: '4px' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px' }}>
                <div className="skeleton" style={{ width: '120px', height: '36px', borderRadius: '8px' }} />
                <div className="skeleton" style={{ width: '100px', height: '36px', borderRadius: '8px' }} />
              </div>
            </div>
          ))}
        </div>
      ) : displayedRides.length === 0 ? (
        <div
          style={{
            padding: '54px 24px',
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            border: '1px solid var(--border-light)',
            textAlign: 'center',
            boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
          }}
        >
          <Calendar size={44} style={{ color: 'var(--text-muted)', margin: '0 auto 16px' }} />
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 8px' }}>
            {activeTab === 'UPCOMING'
              ? 'No Upcoming Rides Scheduled'
              : activeTab === 'COMPLETED'
              ? 'No Completed Rides in History'
              : 'No Cancelled Rides'}
          </h2>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', maxWidth: '460px', margin: '0 auto 24px', lineHeight: '1.5' }}>
            {activeTab === 'UPCOMING'
              ? 'You do not have any future campus commutes scheduled. Plan your route, register your car, and help peers get to campus.'
              : activeTab === 'COMPLETED'
              ? 'Rides that have departed and concluded will be archived here for record keeping.'
              : 'Rides you cancel will appear here for audit and tracking.'}
          </p>

          {activeTab === 'UPCOMING' && (
            <Link to="/offer-ride" style={{ textDecoration: 'none' }}>
              <Button variant="primary" size="md" leftIcon={<PlusCircle size={16} />}>
                Publish a Ride Now
              </Button>
            </Link>
          )}
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 330px), 1fr))',
            gap: '20px',
          }}
        >
          {displayedRides.map((ride) => {
            const hasPending = (ride.pendingBookingsCount || 0) > 0;
            const editable = isEditable(ride);
            const lockNotice = isLockNoticeApplicable(ride);
            const totalPassengerCapacity =
              ride.rideType === 'CAB_SHARE' && ride.cabShare
                ? Math.max(0, ride.cabShare.totalCapacity - 1)
                : (ride.totalSeats ?? 0);
            const confirmedCount = Math.max(0, totalPassengerCapacity - ride.availableSeats);

            return (
              <div
                key={ride.id}
                style={{
                  backgroundColor: '#ffffff',
                  borderRadius: '14px',
                  border: hasPending ? '1.5px solid #f59e0b' : '1px solid var(--border-light)',
                  padding: '20px',
                  boxShadow: hasPending ? '0 4px 14px rgba(245, 158, 11, 0.12)' : '0 1px 3px rgba(0,0,0,0.04)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '16px',
                  position: 'relative',
                  transition: 'all 0.15s ease',
                }}
                className="my-ride-card"
              >
                <div>
                  {/* Top Status & Price Row */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '14px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <StatusBadge
                        status={
                          ride.status === 'CANCELLED'
                            ? 'CANCELLED'
                            : ride.status === 'COMPLETED'
                            ? 'COMPLETED'
                            : activeTab === 'COMPLETED'
                            ? 'COMPLETED'
                            : 'UPCOMING'
                        }
                        domain="ride"
                      />

                      {ride.rideType === 'CAB_SHARE' && (
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            padding: '3px 8px',
                            borderRadius: '12px',
                            backgroundColor: '#fef3c7',
                            color: '#92400e',
                            border: '1px solid #fde68a',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                          id={`badge-cab-share-${ride.id}`}
                        >
                          <Users size={11} /> CAB SHARE
                        </span>
                      )}

                      {hasPending && (
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            padding: '3px 8px',
                            borderRadius: '12px',
                            backgroundColor: '#fef3c7',
                            color: '#b45309',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Sparkles size={11} /> {ride.pendingBookingsCount} Pending
                        </span>
                      )}
                    </div>

                    {ride.rideType === 'CAB_SHARE' && ride.cabShare ? (
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '1.25rem', fontWeight: 800, color: '#92400e' }}>
                          ₹{ride.cabShare.finalTotalFare ?? ride.cabShare.estimatedTotalFare}
                        </span>
                        <span style={{ fontSize: '0.72rem', fontWeight: 500, color: 'var(--text-muted)', display: 'block' }}>
                          {ride.cabShare.finalTotalFare ? 'Final total fare' : 'Est. total fare'}
                        </span>
                      </div>
                    ) : (
                      <span style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--color-brand-700)' }}>
                        ₹{ride.costPerSeat ?? 0}{' '}
                        <span style={{ fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-muted)' }}>
                          /seat
                        </span>
                      </span>
                    )}
                  </div>

                  {/* Route Spine Display */}
                  <div style={{ marginBottom: '14px' }}>
                    <RouteSpine
                      origin={ride.origin}
                      destination={ride.destination}
                      variant="compact"
                    />
                  </div>

                  {/* Date, Vehicle, and Seats Specs */}
                  <div
                    style={{
                      padding: '12px',
                      backgroundColor: 'var(--bg-subtle, #f8fafc)',
                      borderRadius: '10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      fontSize: '0.825rem',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Clock size={14} style={{ color: ride.rideType === 'CAB_SHARE' ? '#d97706' : 'var(--color-brand-600)' }} />
                      <span style={{ fontWeight: 600 }}>{formatDeparture(ride.departureTime)}</span>
                    </div>

                    {ride.rideType === 'CAB_SHARE' ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Users size={14} style={{ color: '#d97706' }} />
                        <span>
                          <strong>{ride.cabShare?.cabService || 'Commercial Shared Cab'}</strong>{' '}
                          <span style={{ color: 'var(--text-muted)' }}>
                            ({ride.cabShare?.totalCapacity ?? ride.totalSeats} seats cap, you occupy 1)
                          </span>
                        </span>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Car size={14} style={{ color: 'var(--color-brand-600)' }} />
                        <span>
                          {ride.vehicle ? (
                            <>
                              <strong>{ride.vehicle.color} {ride.vehicle.make} {ride.vehicle.model}</strong>{' '}
                              <span style={{ color: 'var(--text-muted)' }}>({ride.vehicle.registrationNumber})</span>
                            </>
                          ) : (
                            'Registered Campus Vehicle'
                          )}
                        </span>
                      </div>
                    )}

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '4px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Users size={14} style={{ color: ride.rideType === 'CAB_SHARE' ? '#d97706' : 'var(--color-brand-600)' }} />
                        <span>
                          <strong>{ride.availableSeats}</strong> of {ride.rideType === 'CAB_SHARE' && ride.cabShare ? ride.cabShare.totalCapacity - 1 : ride.totalSeats} passenger seats open
                        </span>
                      </div>

                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {confirmedCount} confirmed
                      </span>
                    </div>

                    {ride.rideType === 'CAB_SHARE' && ride.cabShare && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '6px', borderTop: '1px dashed var(--border-light)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem', color: '#92400e' }}>
                          <span>Current split ({confirmedCount + 1} pax):</span>
                          <strong>~₹{Math.ceil((ride.cabShare.finalTotalFare ?? ride.cabShare.estimatedTotalFare) / (confirmedCount + 1))} / person</strong>
                        </div>
                        {(ride.status === 'SCHEDULED' || ride.status === 'IN_PROGRESS') && (
                          <div style={{ fontSize: '0.75rem', color: '#78350f', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '8px 10px', lineHeight: 1.45 }}>
                            {ride.pickupDescription ? (
                              <div style={{ marginBottom: '3px' }}>
                                <strong>Meetup Spot:</strong> {ride.pickupDescription}
                              </div>
                            ) : null}
                            <strong>Cab Safety:</strong> Share the cab number &amp; pickup spot with confirmed riders in chat before departure. All riders are verified campus peers.
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 15-Minute Edit Lock Notice */}
                  {lockNotice && (
                    <div
                      style={{
                        marginTop: '10px',
                        padding: '6px 10px',
                        backgroundColor: '#fff7ed',
                        border: '1px solid #ffedd5',
                        borderRadius: '6px',
                        fontSize: '0.75rem',
                        color: '#c2410c',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <Info size={13} />
                      <span>Editing locked (within 15 minutes of departure)</span>
                    </div>
                  )}
                </div>

                {/* Bottom Card Actions */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid var(--border-light)', paddingTop: '14px' }}>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {/* View Passenger Requests Button (Active/Upcoming rides only) */}
                    {(ride.status === 'SCHEDULED' || ride.status === 'IN_PROGRESS') && (
                    <button
                      type="button"
                      onClick={() => setSelectedRideForRequests(ride)}
                      style={{
                        flex: 1,
                        padding: '8px 12px',
                        backgroundColor: hasPending ? '#fef3c7' : 'var(--bg-subtle, #f8fafc)',
                        border: hasPending ? '1px solid #f59e0b' : '1px solid var(--border-medium)',
                        borderRadius: '8px',
                        fontSize: '0.825rem',
                        fontWeight: 700,
                        color: hasPending ? '#b45309' : 'var(--text-primary)',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        transition: 'background-color 0.1s ease',
                      }}
                      id={`btn-requests-${ride.id}`}
                    >
                      <Ticket size={14} style={{ color: hasPending ? '#d97706' : 'var(--color-brand-600)' }} />
                      <span>Requests</span>
                      {hasPending ? (
                        <span
                          style={{
                            padding: '1px 6px',
                            borderRadius: '9999px',
                            backgroundColor: '#d97706',
                            color: '#ffffff',
                            fontSize: '0.7rem',
                            fontWeight: 800,
                          }}
                        >
                          {ride.pendingBookingsCount}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          ({confirmedCount})
                        </span>
                      )}
                    </button>
                    )}

                    {/* Update Final Cab Fare Button (Organiser only, active rides) */}
                    {ride.rideType === 'CAB_SHARE' && (ride.status === 'SCHEDULED' || ride.status === 'IN_PROGRESS') && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleOpenFareModal(ride)}
                        leftIcon={<IndianRupee size={13} style={{ color: '#d97706' }} />}
                        id={`btn-update-fare-${ride.id}`}
                        style={{ borderColor: '#fde68a', color: '#92400e', backgroundColor: '#fffbeb' }}
                      >
                        {ride.cabShare?.finalTotalFare ? 'Revise Fare' : 'Update Final Fare'}
                      </Button>
                    )}

                    {/* Edit Booking Deadline Button (Organiser only, before departure) */}
                    {ride.rideType === 'CAB_SHARE' && ride.status === 'SCHEDULED' && activeTab === 'UPCOMING' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDeadlineModalRide(ride);
                          setDeadlineModalError(null);
                          const currentDl = ride.cabShare?.bookingDeadline
                            ? new Date(ride.cabShare.bookingDeadline)
                            : new Date(Date.now() + 15 * 60 * 1000);
                          const pad = (n: number) => String(n).padStart(2, '0');
                          setNewBookingDeadline(
                            `${currentDl.getFullYear()}-${pad(currentDl.getMonth() + 1)}-${pad(currentDl.getDate())}T${pad(currentDl.getHours())}:${pad(currentDl.getMinutes())}`,
                          );
                        }}
                        leftIcon={<Clock size={13} style={{ color: '#2563eb' }} />}
                        id={`btn-edit-deadline-${ride.id}`}
                      >
                        Edit Deadline
                      </Button>
                    )}

                    {/* Edit Ride Button (Own Vehicle rides only) */}
                    {ride.rideType !== 'CAB_SHARE' && ride.status === 'SCHEDULED' && activeTab === 'UPCOMING' && (
                      <Link
                        to={editable ? `/offer-ride?edit=${ride.id}` : '#'}
                        style={{
                          textDecoration: 'none',
                          pointerEvents: editable ? 'auto' : 'none',
                        }}
                      >
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!editable}
                          title={editable ? 'Edit ride schedule/seats' : 'Editing disabled within 15 minutes of departure'}
                          leftIcon={<Edit2 size={13} />}
                          id={`btn-edit-${ride.id}`}
                          style={{ minWidth: '44px', minHeight: '44px' }}
                        >
                          Edit
                        </Button>
                      </Link>
                    )}

                    {/* Tracking Button (Private car rides only; Shared Cabs use Group Chat & Fare Split) */}
                    {ride.rideType !== 'CAB_SHARE' && (ride.status === 'SCHEDULED' || ride.status === 'IN_PROGRESS') && (
                      <Link
                        to={`/rides/${ride.id}/track`}
                        style={{ textDecoration: 'none' }}
                      >
                        <Button
                          variant={ride.status === 'IN_PROGRESS' ? 'primary' : 'outline'}
                          size="sm"
                          leftIcon={<Radio size={13} style={ride.status === 'IN_PROGRESS' ? { animation: 'map-pulse 1.5s infinite' } : undefined} />}
                          id={`btn-track-${ride.id}`}
                        >
                          {ride.status === 'IN_PROGRESS' ? 'Live Tracking' : 'Start & Track'}
                        </Button>
                      </Link>
                    )}

                    {/* Share to WhatsApp Button */}
                    {(ride.status === 'SCHEDULED' || ride.status === 'IN_PROGRESS') && ride.availableSeats > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleShareWhatsApp(ride)}
                        leftIcon={<Share2 size={13} style={{ color: '#16a34a' }} />}
                        id={`btn-share-${ride.id}`}
                        title="Share ride link to WhatsApp"
                      >
                        Share
                      </Button>
                    )}

                    {/* Complete Ride Button */}
                    {(ride.status === 'SCHEDULED' || ride.status === 'IN_PROGRESS') && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={completingId === ride.id}
                        onClick={() => handleCompleteRide(ride.id)}
                        leftIcon={completingId === ride.id ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} style={{ color: '#16a34a' }} />}
                        id={`btn-complete-${ride.id}`}
                      >
                        Mark Completed
                      </Button>
                    )}

                    {/* Cancel Ride Button */}
                    {ride.status === 'SCHEDULED' && activeTab === 'UPCOMING' && (
                      <Button
                        variant="outline"
                        size="sm"
                        title="Cancel this published ride"
                        onClick={() => {
                          setRideToCancel(ride);
                          setCancelError(null);
                        }}
                        leftIcon={<Trash2 size={13} style={{ color: '#dc2626' }} />}
                        id={`btn-cancel-${ride.id}`}
                        style={{ minWidth: '44px', minHeight: '44px', borderColor: '#fecaca', color: '#dc2626' }}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* =========================================================================
          MODAL 1: PASSENGER REQUESTS & SEAT MANAGEMENT MODAL
          ========================================================================= */}
      {selectedRideForRequests && (
        <Modal
          isOpen={Boolean(selectedRideForRequests)}
          onClose={() => setSelectedRideForRequests(null)}
          title="Passenger Seat Requests"
          maxWidth="640px"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Corridor Header Summary */}
            <div
              style={{
                padding: '14px 16px',
                backgroundColor: 'var(--color-brand-50, #eff6ff)',
                borderRadius: '10px',
                border: '1px solid var(--color-brand-200, #bfdbfe)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--color-brand-900)' }}>
                  {selectedRideForRequests.origin} &rarr; {selectedRideForRequests.destination}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {formatDeparture(selectedRideForRequests.departureTime)}
                </div>
              </div>

              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--color-brand-700)' }}>
                  {selectedRideForRequests.availableSeats} of {selectedRideForRequests.totalSeats} seats open
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  ₹{selectedRideForRequests.costPerSeat ?? 0} /seat
                </div>
              </div>
            </div>

            {/* Modal Action Messages */}
            {requestActionMessage && (
              <div
                style={{
                  padding: '10px 14px',
                  backgroundColor: requestActionMessage.type === 'success' ? '#dcfce7' : '#fee2e2',
                  border: `1px solid ${requestActionMessage.type === 'success' ? '#86efac' : '#fecaca'}`,
                  borderRadius: '8px',
                  color: requestActionMessage.type === 'success' ? '#166534' : '#991b1b',
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                {requestActionMessage.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                <span>{requestActionMessage.text}</span>
              </div>
            )}

            {/* Requests List */}
            {loadingRequests ? (
              <div style={{ padding: '36px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
                <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 8px' }} />
                <div style={{ fontSize: '0.85rem' }}>Loading passenger requests...</div>
              </div>
            ) : rideRequests.length === 0 ? (
              <div
                style={{
                  padding: '36px 16px',
                  textAlign: 'center',
                  backgroundColor: 'var(--bg-subtle, #f8fafc)',
                  borderRadius: '10px',
                  border: '1px dashed var(--border-medium)',
                }}
              >
                <Ticket size={32} style={{ color: 'var(--text-muted)', margin: '0 auto 10px' }} />
                <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                  No Seat Requests Yet
                </div>
                <div style={{ fontSize: '0.825rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Verified peers from your {user?.audience} cohort will appear here when they request seats on this commute.
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '420px', overflowY: 'auto' }}>
                {rideRequests.map((req) => {
                  const isPending = req.status === 'PENDING';
                  const isConfirmed = req.status === 'CONFIRMED';
                  const isProcessing = requestActionLoadingId === req.id;
                  const isRejecting = rejectingBookingId === req.id;
                  const hasEnoughSeats = selectedRideForRequests.availableSeats >= req.requestedSeats;

                  return (
                    <div
                      key={req.id}
                      style={{
                        padding: '14px',
                        backgroundColor: '#ffffff',
                        borderRadius: '10px',
                        border: isPending ? '1.5px solid #fde68a' : '1px solid var(--border-light)',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {req.passengerAvatarUrl ? (
                            <img
                              src={req.passengerAvatarUrl}
                              alt={req.passengerName}
                              style={{ width: '28px', height: '28px', borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border-light)', flexShrink: 0 }}
                            />
                          ) : (
                            <div
                              style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '50%',
                                backgroundColor: 'var(--color-brand-100)',
                                color: 'var(--color-brand-700)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 700,
                                fontSize: '0.75rem',
                                flexShrink: 0,
                              }}
                            >
                              {req.passengerName.charAt(0)}
                            </div>
                          )}
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '0.925rem', color: 'var(--text-primary)' }}>
                              {req.passengerName}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                              Requested {req.requestedSeats} seat{req.requestedSeats > 1 ? 's' : ''} &bull; {new Date(req.createdAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                            </div>
                          </div>
                        </div>

                        {/* Status Badge */}
                        <span
                          style={{
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            padding: '3px 8px',
                            borderRadius: '6px',
                            backgroundColor:
                              req.status === 'CONFIRMED'
                                ? '#dcfce7'
                                : req.status === 'PENDING'
                                ? '#fef3c7'
                                : req.status === 'REJECTED'
                                ? '#fee2e2'
                                : '#f1f5f9',
                            color:
                              req.status === 'CONFIRMED'
                                ? '#166534'
                                : req.status === 'PENDING'
                                ? '#b45309'
                                : req.status === 'REJECTED'
                                ? '#991b1b'
                                : '#64748b',
                            textTransform: 'uppercase',
                          }}
                        >
                          {req.status}
                        </span>
                      </div>

                      {/* Confirmed Passenger Contact Details (Privacy-Safe) */}
                      {isConfirmed && req.passengerPhone && (
                        <div
                          style={{
                            padding: '6px 10px',
                            backgroundColor: '#f0fdf4',
                            border: '1px solid #bbf7d0',
                            borderRadius: '6px',
                            fontSize: '0.8rem',
                            color: '#166534',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <Phone size={12} />
                          <span>Contact: <strong>{req.passengerPhone}</strong> (Confirmed Rider)</span>
                        </div>
                      )}

                      {/* Chat with Passenger Link */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Link to={`/messages?bookingId=${req.id}`}>
                          <Button
                            variant="outline"
                            size="sm"
                            leftIcon={<MessageSquare size={13} style={{ color: '#2563eb' }} />}
                            id={`btn-chat-passenger-${req.id}`}
                          >
                            Chat with Passenger
                          </Button>
                        </Link>
                      </div>

                      {/* Rejection / Cancellation Reason Note */}
                      {(req.status === 'REJECTED' || req.status === 'CANCELLED') && req.cancellationReason && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                          Reason: {req.cancellationReason}
                        </div>
                      )}

                      {/* Pending Action Buttons */}
                      {isPending && (
                        <div>
                          {isRejecting ? (
                            <div style={{ marginTop: '6px', padding: '10px', backgroundColor: '#fef2f2', borderRadius: '8px', border: '1px solid #fecaca' }}>
                              <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#991b1b', marginBottom: '6px' }}>
                                Reason for declining (optional):
                              </div>
                              <input
                                type="text"
                                placeholder="e.g. Schedule changed / fully occupied"
                                value={rejectReason}
                                onChange={(e) => setRejectReason(e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '6px 10px',
                                  fontSize: '0.8rem',
                                  borderRadius: '6px',
                                  border: '1px solid #fca5a5',
                                  marginBottom: '8px',
                                  boxSizing: 'border-box',
                                }}
                              />
                              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setRejectingBookingId(null)}
                                  disabled={isProcessing}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={isProcessing}
                                  onClick={() => handleConfirmReject(req.id)}
                                  style={{ backgroundColor: '#dc2626', borderColor: '#dc2626' }}
                                >
                                  {isProcessing ? 'Declining...' : 'Confirm Decline'}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'flex-end', marginTop: '4px' }}>
                              {!hasEnoughSeats && (
                                <span style={{ fontSize: '0.75rem', color: '#dc2626', fontWeight: 600, marginRight: 'auto' }}>
                                  ⚠️ Insufficient seats ({selectedRideForRequests.availableSeats} available)
                                </span>
                              )}

                              <Button
                                variant="outline"
                                size="sm"
                                disabled={isProcessing}
                                onClick={() => setRejectingBookingId(req.id)}
                                leftIcon={<X size={12} />}
                                style={{ color: '#dc2626', borderColor: '#fca5a5' }}
                              >
                                Decline
                              </Button>

                              <Button
                                variant="primary"
                                size="sm"
                                disabled={isProcessing || !hasEnoughSeats}
                                onClick={() => handleApproveRequest(req.id)}
                                leftIcon={isProcessing ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                                style={{ backgroundColor: '#16a34a', borderColor: '#16a34a' }}
                              >
                                {isProcessing ? 'Approving...' : 'Approve Request'}
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--border-light)', paddingTop: '14px' }}>
              <Button variant="outline" size="sm" onClick={() => setSelectedRideForRequests(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* =========================================================================
          MODAL 2: CONFIRMATION MODAL FOR RIDE CANCELLATION
          ========================================================================= */}
      {rideToCancel && (
        <Modal
          isOpen={Boolean(rideToCancel)}
          onClose={() => setRideToCancel(null)}
          title={rideToCancel.rideType === 'CAB_SHARE' ? 'Cancel Shared Cab Journey' : 'Cancel Published Ride'}
          maxWidth="500px"
        >
          {(() => {
            const diffHours = (new Date(rideToCancel.departureTime).getTime() - Date.now()) / (1000 * 60 * 60);
            const isLastMinute = diffHours <= 2 && diffHours > -1;
            const isInvalidOther = driverCancelReason === 'Other' && driverCustomReason.trim().length < 4;
            const canSubmit = !cancelling && (!isLastMinute || driverAckLateCancel) && !isInvalidOther;

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div
                  style={{
                    padding: '12px 14px',
                    backgroundColor: '#fef2f2',
                    border: '1px solid #fecaca',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                  }}
                >
                  <AlertTriangle size={18} style={{ color: '#dc2626', marginTop: '2px', flexShrink: 0 }} />
                  <div style={{ fontSize: '0.85rem', color: '#991b1b', lineHeight: '1.4' }}>
                    Cancel your {rideToCancel.rideType === 'CAB_SHARE' ? 'shared cab journey' : 'ride'} from <strong>{rideToCancel.origin}</strong> to <strong>{rideToCancel.destination}</strong> scheduled for <strong>{formatDeparture(rideToCancel.departureTime)}</strong>?
                  </div>
                </div>

                {isLastMinute && (
                  <div
                    style={{
                      padding: '12px 14px',
                      backgroundColor: '#fffbeb',
                      border: '1.5px solid #f59e0b',
                      borderRadius: '8px',
                      color: '#92400e',
                      fontSize: '0.825rem',
                      lineHeight: '1.4',
                    }}
                  >
                    <strong>⚠️ Short-Notice Cancellation Penalty:</strong>
                    <div style={{ marginTop: '4px' }}>
                      This ride departs in less than 2 hours. Cancelling on short notice leaves campus peers stranded without commute alternatives. Repeated last-minute cancellations negatively impact your reliability score and trigger temporary driver suspension.
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', cursor: 'pointer', fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={driverAckLateCancel}
                        onChange={(e) => setDriverAckLateCancel(e.target.checked)}
                        style={{ accentColor: '#d97706', width: '16px', height: '16px' }}
                      />
                      <span>I understand the impact on my riders and reliability score</span>
                    </label>
                  </div>
                )}

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                    Reason for Cancellation *
                  </label>
                  <select
                    value={driverCancelReason}
                    onChange={(e) => setDriverCancelReason(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      fontSize: '0.875rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-medium)',
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <option value="Personal emergency">Personal emergency / Sudden illness</option>
                    <option value="Class or exam schedule change">Class or exam schedule change</option>
                    <option value="Vehicle mechanical issue">Vehicle issue / Breakdown / Flat tyre</option>
                    <option value="Severe weather / Waterlogging">Inclement weather / Rain / Waterlogging</option>
                    <option value="Other">Other reason (specify below)</option>
                  </select>

                  {driverCancelReason === 'Other' && (
                    <input
                      type="text"
                      placeholder="Please specify why you are cancelling..."
                      value={driverCustomReason}
                      onChange={(e) => setDriverCustomReason(e.target.value)}
                      style={{
                        width: '100%',
                        marginTop: '8px',
                        padding: '8px 12px',
                        fontSize: '0.85rem',
                        borderRadius: '8px',
                        border: '1px solid var(--border-medium)',
                      }}
                    />
                  )}
                </div>

                <div style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
                  Confirmed riders will be notified immediately with your stated reason.
                </div>

                {cancelError && (
                  <div
                    style={{
                      padding: '8px 12px',
                      backgroundColor: '#fee2e2',
                      border: '1px solid #fecaca',
                      borderRadius: '6px',
                      color: '#991b1b',
                      fontSize: '0.8rem',
                    }}
                  >
                    {cancelError}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--border-light)', paddingTop: '12px' }}>
                  <Button variant="outline" size="sm" onClick={() => setRideToCancel(null)} disabled={cancelling}>
                    Keep Ride
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!canSubmit}
                    onClick={handleConfirmCancelRide}
                    style={{
                      backgroundColor: canSubmit ? '#dc2626' : '#94a3b8',
                      borderColor: canSubmit ? '#dc2626' : '#94a3b8',
                      cursor: canSubmit ? 'pointer' : 'not-allowed',
                    }}
                  >
                    {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
                  </Button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* =========================================================================
          MODAL 3: UPDATE FINAL CAB FARE MODAL
          ========================================================================= */}
      {fareModalRide && (
        <Modal
          isOpen={Boolean(fareModalRide)}
          onClose={() => setFareModalRide(null)}
          title="Update Final Cab Fare"
          maxWidth="480px"
        >
          <form onSubmit={handleUpdateCabFare} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ padding: '12px 14px', backgroundColor: '#fffbeb', borderRadius: '8px', border: '1px solid #fde68a', fontSize: '0.85rem', color: '#92400e' }}>
              <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                {fareModalRide.origin} &rarr; {fareModalRide.destination}
              </div>
              <div>
                Current Total: <strong>₹{fareModalRide.cabShare?.finalTotalFare ?? fareModalRide.cabShare?.estimatedTotalFare}</strong> (Revision #{fareModalRide.cabShare?.fareRevision ?? 1})
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
                Actual Final Cab Fare (₹) <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input
                type="number"
                min="50"
                max="20000"
                required
                value={newFinalFare}
                onChange={(e) => setNewFinalFare(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="e.g. 520"
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-medium)',
                  fontSize: '0.95rem',
                  boxSizing: 'border-box',
                }}
              />
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
                From driver meter or commercial app receipt (Uber, Ola, etc.)
              </span>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
                Reason for Revision <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <textarea
                required
                rows={2}
                value={fareRevisionReason}
                onChange={(e) => setFareRevisionReason(e.target.value)}
                placeholder="e.g. Driver meter was ₹520 due to peak traffic / toll charges."
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-medium)',
                  fontSize: '0.85rem',
                  boxSizing: 'border-box',
                  resize: 'vertical',
                }}
              />
            </div>

            {/* Live split calculation preview */}
            {(() => {
              const fareNum = Number(newFinalFare);
              const confirmedRiders = (fareModalRide.confirmedBookingsCount || 0);
              const totalParticipants = confirmedRiders + 1; // organiser + confirmed riders
              const perPersonEst = fareNum > 0 ? Math.ceil(fareNum / totalParticipants) : 0;

              return (
                <div style={{ padding: '12px', backgroundColor: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0', fontSize: '0.8rem', color: '#166534' }}>
                  <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                    Fare Split Preview:
                  </div>
                  <div>
                    {totalParticipants} participant{totalParticipants > 1 ? 's' : ''} (You + {confirmedRiders} confirmed passenger{confirmedRiders === 1 ? '' : 's'})
                  </div>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, marginTop: '4px', color: '#15803d' }}>
                    ~₹{perPersonEst} / person
                  </div>
                  <div style={{ fontSize: '0.725rem', color: '#166534', marginTop: '4px' }}>
                    Confirmed passengers will receive an instant notification and must acknowledge this updated fare in their bookings.
                  </div>
                </div>
              );
            })()}

            {fareModalError && (
              <div style={{ padding: '8px 12px', backgroundColor: '#fee2e2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '0.8rem' }}>
                {fareModalError}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--border-light)', paddingTop: '12px' }}>
              <Button variant="outline" size="sm" type="button" onClick={() => setFareModalRide(null)} disabled={updatingFare}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" type="submit" disabled={updatingFare}>
                {updatingFare ? 'Submitting...' : 'Confirm Fare Update'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* =========================================================================
          MODAL 4: EDIT CAB BOOKING DEADLINE MODAL
          ========================================================================= */}
      {deadlineModalRide && (
        <Modal
          isOpen={Boolean(deadlineModalRide)}
          onClose={() => setDeadlineModalRide(null)}
          title="Edit Booking Deadline"
          maxWidth="440px"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!token || !deadlineModalRide || !newBookingDeadline) return;
              setUpdatingDeadline(true);
              setDeadlineModalError(null);
              try {
                const iso = new Date(newBookingDeadline).toISOString();
                const res = await fetch(`/api/rides/${deadlineModalRide.id}/cab-deadline`, {
                  method: 'PATCH',
                  headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                  },
                  body: JSON.stringify({ bookingDeadline: iso }),
                });
                const body = await res.json().catch(() => ({}));
                if (!res.ok) {
                  throw new Error(body.message || 'Unable to update booking deadline.');
                }
                setActionSuccess('Shared cab booking deadline updated!');
                setDeadlineModalRide(null);
                await fetchMyRides();
              } catch (err: any) {
                setDeadlineModalError(err.message || 'Failed to update booking deadline.');
              } finally {
                setUpdatingDeadline(false);
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
          >
            <div style={{ padding: '12px 14px', backgroundColor: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe', fontSize: '0.85rem', color: '#1e40af' }}>
              <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                {deadlineModalRide.origin} &rarr; {deadlineModalRide.destination}
              </div>
              <div>
                Departure: <strong>{formatDeparture(deadlineModalRide.departureTime)}</strong>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
                New Booking Deadline <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input
                type="datetime-local"
                required
                id="input-edit-cab-deadline"
                value={newBookingDeadline}
                onChange={(e) => setNewBookingDeadline(e.target.value)}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-medium)',
                  fontSize: '0.9rem',
                  boxSizing: 'border-box',
                }}
              />
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
                Must be in the future and before the departure time.
              </span>
            </div>

            {deadlineModalError && (
              <div style={{ padding: '8px 12px', backgroundColor: '#fee2e2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '0.8rem' }}>
                {deadlineModalError}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--border-light)', paddingTop: '12px' }}>
              <Button variant="outline" size="sm" type="button" onClick={() => setDeadlineModalRide(null)} disabled={updatingDeadline}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" type="submit" disabled={updatingDeadline} id="btn-save-cab-deadline">
                {updatingDeadline ? 'Saving...' : 'Save Deadline'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </PageShell>
  );
};
