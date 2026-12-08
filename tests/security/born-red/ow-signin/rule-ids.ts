/**
 * The rule each refusal fixture must name. PROPOSED here until Bloodraven adds
 * an `expect_rule` field to every refuse fixture in the token contract (OCR-docs
 * PR 236); then this table is deleted and the fixture field is read instead.
 *
 * Derived from section 2 of the contract (the order the checks run in).
 * ONE-LINE QUESTIONS for Bloodraven where the text allows two answers:
 *   audience_array: tc.time (step 3 names `aud`) or tc.contents (shape)?
 *   unknown_kid, overlap_ended_old_key, ose_token_on_ow, ow_token_on_ose:
 *     tc.header ("kid must name a key in the side's own set") or tc.signature?
 *   signature_wrong_encoding: tc.signature (assumed) or tc.header?
 */
export const EXPECTED_RULE: Record<string, string> = {
  alg_none: 'tc.header',
  alg_hs256_key_confusion: 'tc.header',
  header_embedded_key: 'tc.header',
  header_key_address: 'tc.header',
  unknown_kid: 'tc.header',
  wrong_signing_key: 'tc.signature',
  overlap_ended_old_key: 'tc.header',
  wrong_issuer: 'tc.time',
  wrong_audience: 'tc.time',
  audience_array: 'tc.time',
  expired: 'tc.time',
  not_yet_valid: 'tc.time',
  lifetime_too_long: 'tc.time',
  missing_jti: 'tc.contents',
  ose_token_on_ow: 'tc.header',
  ow_token_on_ose: 'tc.header',
  forged_matching_audience_on_ow: 'tc.signature',
  forged_matching_audience_on_ose: 'tc.signature',
  extra_claim_email: 'tc.contents',
  extra_claim_name: 'tc.contents',
  extra_claim_tier: 'tc.contents',
  extra_claim_count: 'tc.contents',
  brand_list: 'tc.contents',
  super_admin_role: 'tc.contents',
  unknown_role: 'tc.contents',
  unknown_designation: 'tc.contents',
  designations_on_ose: 'tc.contents',
  sub_is_email: 'tc.contents',
  brand_mismatch: 'tc.brand',
  revoked_by_valid_after: 'tc.valid_after',
  valid_after_equal: 'tc.valid_after',
  exp_equals_now: 'tc.time',
  nbf_one_second_ahead: 'tc.time',
  iat_in_future: 'tc.time',
  oversized_token: 'tc.header',
  alg_lowercase: 'tc.header',
  header_crit: 'tc.header',
  signature_wrong_encoding: 'tc.signature',
  duplicate_claim_names: 'tc.contents',
  sub_wrong_length: 'tc.contents',
  sub_not_hex: 'tc.contents',
  role_without_brand: 'tc.contents',
  brand_without_role: 'tc.contents',
};

/** Rule ids the sign-in service (issuer) names. PROPOSED; Jon and Bloodraven confirm. */
export const R = {
  refreshReuse: 'r1.refresh_reuse',
  sessionEnded: 'r1.session_ended',
  validAfterRefresh: 'r1.valid_after',
  erased: 'r1.erased',
  codeFlowOnly: 'r3.code_flow_only',
  pkce: 'r3.pkce',
  redirectExact: 'r3.redirect_exact',
  state: 'r3.state',
  nonce: 'r3.nonce',
  codeUsed: 'r3.code_used',
  codeExpired: 'r3.code_expired',
  codeBinding: 'r3.code_binding',
  linkUsed: 'r5.link_used',
  linkExpired: 'r5.link_expired',
  codeRevoked: 'r5.code_revoked',
  backupUsed: 'r5.code_used',
  delay: 'r5.delay',
  limit: 'r6.limit',
  limiterDown: 'r6.store_down',
  badCredential: 'r6.bad_credential',
} as const;
