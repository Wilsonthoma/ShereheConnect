import { OrganizerEventsService } from './organizer-events.service';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from './events.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('OrganizerEventsService', () => {
  it('ignores legacy plan limits when a verified organizer creates an event', async () => {
    const createdEvent = {
      id: 'event-1',
      title: 'Community Concert',
      slug: 'community-concert',
    };
    const prismaMock = {
      organizerProfile: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ id: 'organizer-1' })
          .mockResolvedValueOnce({
            id: 'organizer-1',
            kycStatus: 'VERIFIED',
            subscriptions: [
              {
                plan: {
                  code: 'STARTER',
                  maxAttendeesEvent: 100,
                  maxEventsPerMonth: 2,
                },
              },
            ],
          }),
      },
      eventCategory: { findUnique: jest.fn().mockResolvedValue(null) },
      event: { create: jest.fn().mockResolvedValue(createdEvent) },
    };
    const eventsMock = {
      generateSlug: jest.fn().mockResolvedValue('community-concert'),
    };
    const service = new OrganizerEventsService(
      prismaMock as unknown as PrismaService,
      eventsMock as unknown as EventsService,
      {} as NotificationsService,
    );

    await expect(
      service.create('user-1', {
        title: 'Community Concert',
        description: 'A local music event',
        venueName: 'Community Hall',
        address: 'Nairobi',
        county: 'Nairobi',
        startsAt: '2027-01-15T17:00:00.000Z',
        endsAt: '2027-01-15T21:00:00.000Z',
        ticketTiers: [{ name: 'General', priceKes: 500, quantityTotal: 500 }],
      }),
    ).resolves.toBe(createdEvent);

    expect(prismaMock.event.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.organizerProfile.findUnique).toHaveBeenCalledTimes(2);
  });
});
