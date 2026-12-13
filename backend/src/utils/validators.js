import { z } from 'zod';

export const INCIDENT_TYPES = ['accident', 'fire', 'flood', 'medical'];
export const SEVERITIES = ['low', 'medium', 'high', 'critical'];
export const INCIDENT_STATUSES = ['reported', 'assigned', 'en_route', 'arrived', 'resolved'];
export const RESOURCE_TYPES = ['ambulance', 'fire_truck', 'rescue_boat', 'police_unit'];
export const RESOURCE_STATUSES = ['available', 'busy', 'maintenance'];

export const createIncidentSchema = z.object({
  type: z.enum(INCIDENT_TYPES),
  severity: z.enum(SEVERITIES),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(1500),
  location: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    address: z.string().trim().min(3).max(300).optional().default('Bengaluru Location'),
    landmark: z.string().trim().max(200).optional().default(''),
  }),
  reporter: z.object({
    name: z.string().trim().min(2, 'Reporter name is required').max(100),
    phone: z.string().trim().min(7, 'Valid phone number is required').max(25),
  }),
  photoUrl: z.string().trim().max(2000).optional().default(''),
});

export const assignTeamSchema = z.object({
  teamId: z.string().trim().min(2),
  note: z.string().trim().max(300).optional(),
});

export const updateStatusSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
  note: z.string().trim().max(300).optional(),
});

export const createResourceSchema = z.object({
  name: z.string().trim().min(3).max(120),
  type: z.enum(RESOURCE_TYPES),
  plateNumber: z.string().trim().min(3).max(30),
  status: z.enum(RESOURCE_STATUSES).default('available'),
  location: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    stationName: z.string().trim().min(2).max(150),
  }),
  assignedTeamId: z.string().trim().nullable().optional().default(null),
  capacity: z.number().int().min(1).max(50).default(2),
  equipment: z.string().trim().max(300).optional().default('Standard emergency kit'),
});

export const updateResourceSchema = createResourceSchema.partial();

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z
    .string()
    .min(4)
    .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
      message: 'Password must not exceed 72 UTF-8 bytes',
    }),
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().toLowerCase(),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(72, 'Password must not exceed 72 characters')
      .refine((val) => val.trim().length > 0, {
        message: 'Password cannot contain only whitespace',
      })
      .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, {
        message: 'Password must not exceed 72 UTF-8 bytes',
      }),
    role: z
      .string()
      .refine((val) => val === 'citizen', {
        message: 'Public registration only allows the citizen role',
      })
      .optional(),
  })
  .strict();

export const updateTeamLocationSchema = z.object({
  lat: z.number().finite().min(-90, 'Latitude must be between -90 and 90').max(90, 'Latitude must be between -90 and 90'),
  lng: z.number().finite().min(-180, 'Longitude must be between -180 and 180').max(180, 'Longitude must be between -180 and 180'),
});
