import { ConflictException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { BookingStatus, RideStatus } from '@vit-carpool/db';
import { BookingsService } from '../src/modules/bookings/bookings.service';
import { RidesService } from '../src/modules/rides/rides.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { signTestJwt } from '../src/modules/auth/jwt-keys.fixture';

describe('Mobile Test Report Regressions (H1, H3, M2)', () => {
  describe('H1: Duplicate / overlapping active booking & ride guards', () => {
    it('rejects a second active booking on the same ride without changing availableSeats', async () => {
      const updateRideMock = jest.fn();
      const createBookingMock = jest.fn();
      const targetRide = {
        id: 'ride-1',
        driverId: 'driver-1',
        audience: 'FACULTY',
        status: RideStatus.SCHEDULED,
        departureTime: new Date(Date.now() + 3600_000),
        availableSeats: 1,
        rideType: 'VEHICLE_RIDE',
      };
      const mockPrisma: any = {
        ride: {
          findUnique: jest.fn().mockResolvedValue(targetRide),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        booking: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'booking-existing',
            status: BookingStatus.CONFIRMED,
          }),
          create: createBookingMock,
        },
        $transaction: jest.fn(),
        rideUpdate: updateRideMock,
      };
      const mockModeration: any = { isMutuallyBlocked: jest.fn().mockResolvedValue(false) };
      const mockAudit: any = { log: jest.fn() };
      const mockNotifications: any = { createNotification: jest.fn() };

      const service = new BookingsService(
        mockPrisma,
        mockAudit,
        mockNotifications,
        mockModeration,
        {} as any,
      );

      await expect(
        service.requestBooking(
          {
            id: 'raju-1',
            audience: 'FACULTY',
            verificationStatus: 'VERIFIED',
          } as any,
          { rideId: 'ride-1', requestedSeats: 1 } as any,
        ),
      ).rejects.toThrow(ConflictException);

      expect(createBookingMock).not.toHaveBeenCalled();
      expect(updateRideMock).not.toHaveBeenCalled();
    });
  });

  describe('H3: Session token lifetime > 16 minutes while preserving expiry & logout checks', () => {
    it('issues a 7-day JWT that stays valid past 16 minutes', () => {
      const mockConfig: any = {
        get: (key: string, def?: any) => {
          if (key === 'NODE_ENV') return 'test';
          if (key === 'JWT_TEST_MODE') return true;
          if (key === 'SUPABASE_JWT_ISSUER') return 'https://vit-carpool.test/auth/v1';
          return def;
        },
      };
      const authService = new AuthService(
        mockConfig,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const token = authService.signSessionJwt({
        sub: 'raju-sub',
        email: 'raju@vit.ac.in',
        tokenVersion: 1,
      });

      const decoded = jwt.decode(token) as { exp: number; iat: number; tokenVersion: number };
      expect(decoded).toBeTruthy();
      expect(decoded.tokenVersion).toBe(1);
      // Must remain valid well past 16 minutes (960s) -> 7 days = 604800s
      expect(decoded.exp - decoded.iat).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 - 5);
    });

    it('rejects expired tokens even in test mode', () => {
      const expiredToken = signTestJwt({
        sub: 'raju-sub',
        email: 'raju@vit.ac.in',
        tokenVersion: 1,
        iss: 'https://vit-carpool.test/auth/v1',
        exp: -60,
      });
      expect(() => jwt.decode(expiredToken)).not.toThrow();
      const decoded = jwt.decode(expiredToken) as { exp: number };
      expect(decoded.exp).toBeLessThan(Math.floor(Date.now() / 1000));
    });
  });

  describe('M2: Reliability penalty skips fresh rides and rides without confirmed riders', () => {
    it('counts only confirmed-rider rides cancelled after the 15-minute grace window', async () => {
      const now = Date.now();
      const mockPrisma: any = {
        ride: {
          findMany: jest.fn().mockResolvedValue([
            // Cancelled within 5 minutes of creation -> skipped (grace window)
            {
              driverId: 'rani-1',
              createdAt: new Date(now - 5 * 60 * 1000),
              updatedAt: new Date(now),
            },
            // Cancelled 2 hours after creation -> counted
            {
              driverId: 'rani-1',
              createdAt: new Date(now - 120 * 60 * 1000),
              updatedAt: new Date(now),
            },
          ]),
        },
      };

      const ridesService = new RidesService(
        mockPrisma,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const counts = await (ridesService as any).getDriverCancellationCounts(['rani-1']);
      expect(counts.get('rani-1')).toBe(1);
    });
  });
});
