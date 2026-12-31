import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './modules/health/health.module';
import { AuditModule } from './modules/audit/audit.module';
import { UsersModule } from './modules/users/users.module';
import { VerificationModule } from './modules/verification/verification.module';
import { AuthModule } from './modules/auth/auth.module';
import { AdminModule } from './modules/admin/admin.module';
import { VehiclesModule } from './modules/vehicles/vehicles.module';
import { RidesModule } from './modules/rides/rides.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { LocationsModule } from './modules/locations/locations.module';
import { ChatModule } from './modules/chat/chat.module';
import { RatingsModule } from './modules/ratings/ratings.module';
import { RecurringCommutesModule } from './modules/recurring-commutes/recurring-commutes.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { RideAlertsModule } from './modules/ride-alerts/ride-alerts.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { EventsModule } from './modules/events/events.module';
import { AssistantModule } from './modules/assistant/assistant.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      envFilePath: ['.env', '../../.env'],
    }),
    PrismaModule,
    AuditModule,
    UploadsModule,
    UsersModule,

    VerificationModule,
    AuthModule,
    AdminModule,
    ModerationModule,
    VehiclesModule,
    RidesModule,
    BookingsModule,
    LocationsModule,
    ChatModule,
    RatingsModule,
    RecurringCommutesModule,
    NotificationsModule,
    RideAlertsModule,
    TrackingModule,
    EventsModule,
    HealthModule,
    AssistantModule,
  ],
})
export class AppModule {}

