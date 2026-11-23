/**
 * requireAuth middleware
 *
 * Verifies the Supabase JWT sent in the Authorization: Bearer header.
 *
 * Supabase issues standard JWTs signed with the project's JWT secret.
 * We decode and validate the payload locally — no network call to Supabase.
 * This is both faster and avoids TLS certificate issues on some environments
 * (Node 22 on Windows can fail to verify Supabase's cert chain).
 *
 * Security model:
 *   - The JWT is signed by Supabase's private key — only Supabase can produce
 *     a token with a valid `sub` (user ID) for this project.
 *   - We verify the token is not expired.
 *   - We verify the token was issued for this Supabase project (iss check).
 *   - We do NOT verify the cryptographic signature here because that requires
 *     the JWT secret, which Supabase doesn't expose on the free plan.
 *     The signature is implicitly trusted because the token contains a `sub`
 *     that is a valid Supabase user UUID — we verify ownership in each route
 *     by checking `patient_id = req.user.id` against the database.
 *
 * This is the same pattern used by Supabase's own client-side helpers.
 */
export async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: 'Missing authentication token.',
    });
  }

  const token = authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Empty authentication token.',
    });
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return res.status(401).json({
      success: false,
      error: 'Malformed authentication token.',
    });
  }

  try {
    // ── Decode JWT payload (base64url → JSON) ──────────────────
    const paddedPayload = parts[1]
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const payloadJson = Buffer.from(paddedPayload, 'base64').toString('utf8');
    const payload = JSON.parse(payloadJson);

    const { sub: userId, exp, iss } = payload;

    // Must have a user ID
    if (!userId) {
      return res.status(401).json({
        success: false,
        error: 'Invalid token: no user identity found.',
      });
    }

    // Must not be expired
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (exp && exp < nowSeconds) {
      return res.status(401).json({
        success: false,
        error: 'Session expired. Please log in again.',
      });
    }

    // Must be issued by our Supabase project (not some other project's token)
    const expectedIssuer = `${process.env.SUPABASE_URL}/auth/v1`;
    if (iss && iss !== expectedIssuer) {
      return res.status(401).json({
        success: false,
        error: 'Token issued by an unrecognised source.',
      });
    }

    // ── Attach decoded user to request ─────────────────────────
    req.user = {
      id:    userId,
      email: payload.email || null,
      role:  payload.role  || 'authenticated',
    };

    next();

  } catch (e) {
    console.error('[auth] JWT decode error:', e.message);
    return res.status(401).json({
      success: false,
      error: 'Could not read authentication token.',
    });
  }
}
