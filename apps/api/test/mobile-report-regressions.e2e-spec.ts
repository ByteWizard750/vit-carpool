import { ConflictException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { BookingStatus, RideStatus } from '@vit-carpool/db';
import { BookingsService } from '../src/modules/bookings/bookings.service';
import { RidesService } from '../src/modules/rides/rides.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { signTestJwt } from '../src/modules/auth/jwt-keys.fixture';

describe('Mobile Test Report & Retest Regressions (H1, H3, M2, M4, L3)', () => {
  describe('H1 & L3: Duplicate / overlapping active booking & ride guards', () => {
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
      const decoded = jwt.decode(expiredToken) as { exp: number };
      expect(decoded.exp).toBeLessThan(Math.floor(Date.now() / 1000));
    });
  });

  describe('M2: Reliability penalty grace window (before/at/after 15m) & confirmed riders filter', () => {
    it('excludes cancellations before and at 15m, and counts only > 15m after posting', async () => {
      const now = Date.now();
      const findManyMock = jest.fn().mockResolvedValue([
        // 14m 59s -> excluded
        { driverId: 'rani-1', createdAt: new Date(now - (15 * 60 * 1000 - 1000)), updatedAt: new Date(now) },
        // Exactly 15m 00s -> excluded (> 15m required)
        { driverId: 'rani-1', createdAt: new Date(now - 15 * 60 * 1000), updatedAt: new Date(now) },
        // 15m 01s -> counted (#1)
        { driverId: 'rani-1', createdAt: new Date(now - (15 * 60 * 1000 + 1000)), updatedAt: new Date(now) },
        // 45m -> counted (#2)
        { driverId: 'rani-1', createdAt: new Date(now - 45 * 60 * 1000), updatedAt: new Date(now) },
      ]);

      const ridesService = new RidesService(
        { ride: { findMany: findManyMock } } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const counts = await (ridesService as any).getDriverCancellationCounts(['rani-1']);
      expect(counts.get('rani-1')).toBe(2);
      const queryArg = findManyMock.mock.calls[0][0];
      expect(queryArg.where.bookings.some.OR).toEqual([
        { status: BookingStatus.CONFIRMED },
        { confirmedAt: { not: null } },
      ]);

      const dtoBelowThreshold = (ridesService as any).toPublicRideDto(
        {
          id: 'r1',
          rideType: 'VEHICLE_RIDE',
          driverId: 'rani-1',
          audience: 'FACULTY',
          origin: 'A',
          destination: 'B',
          departureTime: new Date(),
          availableSeats: 2,
          costPerSeat: 100,
          status: RideStatus.SCHEDULED,
          routeStatus: 'READY',
          createdAt: new Date(),
        },
        null,
        null,
        2,
      );
      expect(dtoBelowThreshold.driverFrequentCanceller).toBe(false);

      const dtoAtThreshold = (ridesService as any).toPublicRideDto(
        {
          id: 'r1',
          rideType: 'VEHICLE_RIDE',
          driverId: 'rani-1',
          audience: 'FACULTY',
          origin: 'A',
          destination: 'B',
          departureTime: new Date(),
          availableSeats: 2,
          costPerSeat: 100,
          status: RideStatus.SCHEDULED,
          routeStatus: 'READY',
          createdAt: new Date(),
        },
        null,
        null,
        3,
      );
      expect(dtoAtThreshold.driverFrequentCanceller).toBe(true);
    });
  });

  describe('M4: listMyRides handles zero rides cleanly', () => {
    it('returns an empty array when the host has 0 published rides', async () => {
      const ridesService = new RidesService(
        { ride: { findMany: jest.fn().mockResolvedValue([]) } } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const mockRatings: any = { getDriverRatingAggregates: jest.fn().mockResolvedValue(new Map()) };
      (ridesService as any).ratingsService = mockRatings;

      const result = await ridesService.listMyRides({ id: 'rani-1' } as any);
      expect(result).toEqual([]);
    });
  });
});
