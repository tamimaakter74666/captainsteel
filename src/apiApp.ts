import express from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest, type UserRole } from './middleware/auth.ts';
import { ensureDatabaseSchema, isDatabaseConfigured } from './db/index.ts';
import {
  createRollingShift,
  createSteelHeat,
  deleteRoleInvite,
  deleteRollingShift,
  deleteSteelHeat,
  getOrCreatePortalUser,
  listRollingShifts,
  listSteelHeats,
  listUsersAndInvites,
  updateRollingShift,
  updateSteelHeat,
  updateUserRole,
  upsertRoleInvite,
} from './db/queries.ts';

const roleEnum = z.enum(['admin', 'rolling_operator', 'steel_operator', 'viewer']);

const rollingShiftSchema = z.object({
  shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  productSize: z.string().trim().min(1).max(32),
  startTime: z.string().trim().min(1).max(32),
  endTime: z.string().trim().min(1).max(32),
  slotDurationMin: z.coerce.number().int().min(15).max(1440),
  chargeType: z.enum(['Hot Charging', 'Reheat (বাত্তি)', 'Both']),
  initialBilletWeightKg: z.coerce.number().min(1).max(5000),
  billetFt: z.coerce.number().min(0).max(100).optional().default(5),
  hotBurningLossPct: z.coerce.number().min(0).max(20),
  reheatBurningLossPct: z.coerce.number().min(0).max(20),
  headTailLossKg: z.coerce.number().min(0).max(500),
  coldShearLossPct: z.coerce.number().min(0).max(20),
  notes: z.string().max(1000).optional().default(''),
  hourlyLogs: z
    .array(
      z.object({
        slotOrder: z.coerce.number().int().min(0).max(96),
        timeSlot: z.string().trim().min(1).max(80),
        counterReading: z.preprocess(
          (val) => (val === null || val === undefined || val === '' ? null : val),
          z.union([z.null(), z.coerce.number().int().min(0).max(100000)]),
        ),
        heatingType: z.enum(['Hot Charging', 'Reheat (বাত্তি)']),
        billetFt: z.preprocess(
          (val) => (val === null || val === undefined || val === '' ? null : val),
          z.union([z.null(), z.coerce.number().min(0).max(100)]),
        ),
        billetWeightKg: z.preprocess(
          (val) => (val === null || val === undefined || val === '' ? null : val),
          z.union([z.null(), z.coerce.number().min(1).max(5000)]),
        ),
        notes: z.string().max(300).optional().default(''),
      }),
    )
    .max(96),
  faultLogs: z
    .array(
      z.object({
        startTime: z.string().trim().min(1).max(32),
        endTime: z.string().trim().min(1).max(32),
        category: z.enum(['Other', 'Mechanical', 'Electrical', 'Power Outage', 'Setup']),
        description: z.string().max(300).optional().default(''),
      }),
    )
    .max(40)
    .default([]),
});

const steelHeatSchema = z.object({
  heatDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dayBn: z.string().trim().max(40).optional().default(''),
  heatNumber: z.string().trim().min(1).max(24),
  patchingLife: z.coerce.number().int().min(0).max(1000).optional().default(0),
  shiftName: z.string().trim().min(1).max(40),
  startTime: z.string().trim().min(1).max(24),
  endTime: z.string().trim().min(1).max(24),
  durationMin: z.coerce.number().int().min(1).max(1440),
  billetFt: z.coerce.number().min(0).max(100).optional().default(5),
  fieldPcs: z.coerce.number().int().min(0).max(10000),
  hotChargingPcs: z.coerce.number().int().min(0).max(10000),
  totalWeightKg: z.coerce.number().min(1).max(500000),
  burningLossPct: z.coerce.number().min(0).max(20).default(1.5),
  electricityUnitsTotal: z.coerce.number().min(0).max(500000).optional().default(0),
  electricityKwhPerMt: z.coerce.number().min(0).max(5000).optional().default(0),
  chemicalKgTotal: z.coerce.number().min(0).max(50000).optional().default(0),
  chemicalGPerKg: z.coerce.number().min(0).max(500).optional().default(0),
  malLossKg: z.coerce.number().min(0).max(50000).optional().default(0),
  ladleReturnKg: z.coerce.number().min(0).max(50000).optional().default(0),
  loadKw: z.coerce.number().min(0).max(100000).optional().default(0),
  notes: z.string().max(1000).optional().default(''),
  supervisor: z.string().trim().max(120).optional().default(''),
});

const inviteSchema = z.object({
  email: z.string().trim().email().max(255),
  role: roleEnum,
  note: z.string().max(200).optional().default(''),
});

const attachPortalUser = async (
  req: AuthRequest,
  res: express.Response,
  next: express.NextFunction,
): Promise<void> => {
  try {
    const uid = req.user?.uid;
    const email = req.user?.email ?? '';
    const displayName = req.user?.name ?? '';
    if (!uid || !email) {
      res.status(401).json({ error: 'Account email is required to access the portal.' });
      return;
    }
    req.portalUser = await getOrCreatePortalUser(uid, email, displayName);
    next();
  } catch (error) {
    console.error('Failed to synchronize portal user:', error);
    res.status(500).json({ error: 'Unable to load your account profile right now.' });
  }
};

const requireRole =
  (allowed: UserRole[]) =>
  (req: AuthRequest, res: express.Response, next: express.NextFunction): void => {
    const role = req.portalUser?.role;
    if (!role || !allowed.includes(role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };

function parsePositiveId(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Normalize Netlify Functions prefix (/.netlify/functions/api/* -> /api/*)
  app.use((req, _res, next) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      const rest = req.url.slice('/.netlify/functions/api'.length);
      req.url = `/api${rest.startsWith('/') || rest === '' ? rest : `/${rest}`}`;
    }
    next();
  });

  const configuredCorsOrigins = (process.env['CORS_ORIGINS'] ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const allowedOrigins = new Set<string>([
    'https://captainsteel.netlify.app',
    ...configuredCorsOrigins,
    ...(process.env['APP_URL'] ? [process.env['APP_URL'].trim()] : []),
  ]);

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const origin = req.headers.origin;
    if (
      origin &&
      (allowedOrigins.has(origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
        /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(origin) ||
        /^https:\/\/[a-z0-9-]+--captainsteel\.netlify\.app$/i.test(origin))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, databaseConfigured: isDatabaseConfigured() });
  });

  // Ensure PostgreSQL is configured & schema exists for all DB-backed /api/* routes
  app.use('/api', async (_req, res, next) => {
    if (!isDatabaseConfigured()) {
      res.status(503).json({
        error:
          'PostgreSQL database is not configured yet. Add DATABASE_URL (from Neon or Supabase) in Netlify Environment variables and redeploy.',
      });
      return;
    }
    try {
      await ensureDatabaseSchema();
      next();
    } catch (error) {
      console.error('Database initialization failed:', error);
      res.status(500).json({ error: 'Database connection or initialization failed.' });
    }
  });

  // Current authenticated user profile
  app.get('/api/me', requireAuth, attachPortalUser, (req: AuthRequest, res) => {
    res.json({ user: req.portalUser });
  });

  // Combined dashboard snapshot
  app.get('/api/dashboard', requireAuth, attachPortalUser, async (_req: AuthRequest, res) => {
    try {
      const [rollingShifts, steelHeats] = await Promise.all([
        listRollingShifts(),
        listSteelHeats(),
      ]);
      res.json({ rollingShifts, steelHeats });
    } catch (error) {
      console.error('Dashboard fetch failed:', error);
      res.status(500).json({ error: 'Failed to load production data.' });
    }
  });

  // --- Rolling Mills Endpoints ---
  app.get('/api/rolling/shifts', requireAuth, attachPortalUser, async (_req, res) => {
    try {
      const shifts = await listRollingShifts();
      res.json({ shifts });
    } catch (error) {
      console.error('Rolling shifts fetch failed:', error);
      res.status(500).json({ error: 'Failed to load Rolling Mills shifts.' });
    }
  });

  app.post(
    '/api/rolling/shifts',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'rolling_operator']),
    async (req: AuthRequest, res) => {
      const parsed = rollingShiftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid Rolling Mills shift data.',
          details: parsed.error.flatten(),
        });
        return;
      }
      try {
        const shift = await createRollingShift(parsed.data, {
          uid: req.portalUser!.uid,
          email: req.portalUser!.email,
        });
        res.status(201).json({ shift });
      } catch (error) {
        console.error('Create rolling shift failed:', error);
        res.status(500).json({ error: 'Failed to save Rolling Mills shift.' });
      }
    },
  );

  app.post(
    '/api/rolling/shifts/import',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'rolling_operator']),
    async (req: AuthRequest, res) => {
      const bulkSchema = z.object({
        shifts: z.array(rollingShiftSchema).min(1).max(60),
      });
      const parsed = bulkSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid Rolling Mills shift records.',
          details: parsed.error.flatten(),
        });
        return;
      }
      try {
        const existing = await listRollingShifts();
        const existingKeys = new Set(
          existing.map(
            (s) =>
              `${s.shiftDate}::${s.productSize.trim().toLowerCase()}::${s.startTime.trim().toLowerCase()}`,
          ),
        );
        let insertedCount = 0;
        let skippedCount = 0;
        const actor = {
          uid: req.portalUser!.uid,
          email: req.portalUser!.email,
        };
        for (const shiftInput of parsed.data.shifts) {
          const key = `${shiftInput.shiftDate}::${shiftInput.productSize.trim().toLowerCase()}::${shiftInput.startTime.trim().toLowerCase()}`;
          if (existingKeys.has(key)) {
            skippedCount += 1;
            continue;
          }
          await createRollingShift(shiftInput, actor);
          existingKeys.add(key);
          insertedCount += 1;
        }
        res.status(201).json({ insertedCount, skippedCount });
      } catch (error) {
        console.error('Bulk rolling shift import failed:', error);
        res.status(500).json({ error: 'Failed to import Rolling Mills shifts.' });
      }
    },
  );

  app.put(
    '/api/rolling/shifts/:id',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'rolling_operator']),
    async (req: AuthRequest, res) => {
      const shiftId = parsePositiveId(req.params.id);
      if (!shiftId) {
        res.status(400).json({ error: 'Invalid shift ID.' });
        return;
      }
      const parsed = rollingShiftSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid Rolling Mills shift data.',
          details: parsed.error.flatten(),
        });
        return;
      }
      try {
        const shift = await updateRollingShift(shiftId, parsed.data);
        if (!shift) {
          res.status(404).json({ error: 'Rolling shift not found.' });
          return;
        }
        res.json({ shift });
      } catch (error) {
        console.error('Update rolling shift failed:', error);
        res.status(500).json({ error: 'Failed to update Rolling Mills shift.' });
      }
    },
  );

  app.delete(
    '/api/rolling/shifts/:id',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'rolling_operator']),
    async (req: AuthRequest, res) => {
      const shiftId = parsePositiveId(req.params.id);
      if (!shiftId) {
        res.status(400).json({ error: 'Invalid shift ID.' });
        return;
      }
      try {
        const ok = await deleteRollingShift(shiftId);
        if (!ok) {
          res.status(404).json({ error: 'Rolling shift not found.' });
          return;
        }
        res.json({ deleted: true });
      } catch (error) {
        console.error('Delete rolling shift failed:', error);
        res.status(500).json({ error: 'Failed to delete Rolling Mills shift.' });
      }
    },
  );

  // --- Steel Mills (Furnace) Endpoints ---
  app.get('/api/steel/heats', requireAuth, attachPortalUser, async (_req, res) => {
    try {
      const heats = await listSteelHeats();
      res.json({ heats });
    } catch (error) {
      console.error('Steel heats fetch failed:', error);
      res.status(500).json({ error: 'Failed to load Steel Mills heats.' });
    }
  });

  app.post(
    '/api/steel/heats',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'steel_operator']),
    async (req: AuthRequest, res) => {
      const parsed = steelHeatSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid Steel Mills heat data.',
          details: parsed.error.flatten(),
        });
        return;
      }
      try {
        const heat = await createSteelHeat(parsed.data, {
          uid: req.portalUser!.uid,
          email: req.portalUser!.email,
        });
        res.status(201).json({ heat });
      } catch (error) {
        console.error('Create steel heat failed:', error);
        res.status(500).json({ error: 'Failed to save Steel Mills heat.' });
      }
    },
  );

  app.post(
    '/api/steel/heats/import',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'steel_operator']),
    async (req: AuthRequest, res) => {
      const bulkSchema = z.object({
        heats: z.array(steelHeatSchema).min(1).max(500),
      });
      const parsed = bulkSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid CSV heat records.',
          details: parsed.error.flatten(),
        });
        return;
      }
      try {
        const existing = await listSteelHeats();
        const existingKeys = new Set(
          existing.map((h) => `${h.heatDate}::${h.heatNumber.trim().toLowerCase()}`),
        );
        let insertedCount = 0;
        let skippedCount = 0;
        const actor = {
          uid: req.portalUser!.uid,
          email: req.portalUser!.email,
        };
        for (const row of parsed.data.heats) {
          const key = `${row.heatDate}::${row.heatNumber.trim().toLowerCase()}`;
          if (existingKeys.has(key)) {
            skippedCount += 1;
            continue;
          }
          await createSteelHeat(row, actor);
          existingKeys.add(key);
          insertedCount += 1;
        }
        res.status(201).json({ insertedCount, skippedCount });
      } catch (error) {
        console.error('Bulk steel heat import failed:', error);
        res.status(500).json({ error: 'Failed to import furnace heats.' });
      }
    },
  );

  app.put(
    '/api/steel/heats/:id',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'steel_operator']),
    async (req: AuthRequest, res) => {
      const heatId = parsePositiveId(req.params.id);
      if (!heatId) {
        res.status(400).json({ error: 'Invalid heat ID.' });
        return;
      }
      const parsed = steelHeatSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid Steel Mills heat data.',
          details: parsed.error.flatten(),
        });
        return;
      }
      try {
        const heat = await updateSteelHeat(heatId, parsed.data);
        if (!heat) {
          res.status(404).json({ error: 'Steel heat record not found.' });
          return;
        }
        res.json({ heat });
      } catch (error) {
        console.error('Update steel heat failed:', error);
        res.status(500).json({ error: 'Failed to update Steel Mills heat.' });
      }
    },
  );

  app.delete(
    '/api/steel/heats/:id',
    requireAuth,
    attachPortalUser,
    requireRole(['admin', 'steel_operator']),
    async (req: AuthRequest, res) => {
      const heatId = parsePositiveId(req.params.id);
      if (!heatId) {
        res.status(400).json({ error: 'Invalid heat ID.' });
        return;
      }
      try {
        const ok = await deleteSteelHeat(heatId);
        if (!ok) {
          res.status(404).json({ error: 'Steel heat record not found.' });
          return;
        }
        res.json({ deleted: true });
      } catch (error) {
        console.error('Delete steel heat failed:', error);
        res.status(500).json({ error: 'Failed to delete Steel Mills heat.' });
      }
    },
  );

  // --- Team & Role Management (Admin Only) ---
  app.get(
    '/api/team',
    requireAuth,
    attachPortalUser,
    requireRole(['admin']),
    async (_req, res) => {
      try {
        const data = await listUsersAndInvites();
        res.json(data);
      } catch (error) {
        console.error('Team fetch failed:', error);
        res.status(500).json({ error: 'Failed to load team accounts.' });
      }
    },
  );

  app.patch(
    '/api/team/users/:id/role',
    requireAuth,
    attachPortalUser,
    requireRole(['admin']),
    async (req, res) => {
      const userId = parsePositiveId(req.params.id);
      if (!userId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const parsed = z.object({ role: roleEnum }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid role selection.' });
        return;
      }
      try {
        const user = await updateUserRole(userId, parsed.data.role);
        if (!user) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }
        res.json({ user });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to update user role.';
        res.status(msg.includes('Superadmin') ? 403 : 400).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/team/invites',
    requireAuth,
    attachPortalUser,
    requireRole(['admin']),
    async (req, res) => {
      const parsed = inviteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please enter a valid email and role.' });
        return;
      }
      try {
        const invite = await upsertRoleInvite(
          parsed.data.email,
          parsed.data.role,
          parsed.data.note,
        );
        res.status(201).json({ invite });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to save role assignment.';
        if (msg.includes('Superadmin')) {
          res.status(403).json({ error: msg });
          return;
        }
        console.error('Role invite upsert failed:', error);
        res.status(500).json({ error: 'Failed to save role assignment.' });
      }
    },
  );

  app.delete(
    '/api/team/invites/:id',
    requireAuth,
    attachPortalUser,
    requireRole(['admin']),
    async (req, res) => {
      const inviteId = parsePositiveId(req.params.id);
      if (!inviteId) {
        res.status(400).json({ error: 'Invalid invite ID.' });
        return;
      }
      try {
        const ok = await deleteRoleInvite(inviteId);
        if (!ok) {
          res.status(404).json({ error: 'Role assignment not found.' });
          return;
        }
        res.json({ deleted: true });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Failed to remove role assignment.';
        if (msg.includes('Superadmin')) {
          res.status(403).json({ error: msg });
          return;
        }
        console.error('Delete role invite failed:', error);
        res.status(500).json({ error: 'Failed to remove role assignment.' });
      }
    },
  );

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
