import assert from 'node:assert/strict';

/** An agreed cost that no other fixture uses: finding it outside the endpoints that publish costs is a leak. */
export const SUPPLIER_COST = '7341.97';

const publishesCosts = route => /^\/(rates\/supplier-(transfers|excursions)|operations\/(service-costs|services\/[^/]+\/cost(s|-options)))/.test(route);

/** Wraps a request so that no other response, successful or not, can carry the agreed cost. */
export const withoutCosts = request => async (route, method = 'GET', ...rest) => {
  const response = await request(route, method, ...rest);
  if (!publishesCosts(route)) assert.ok(!(JSON.stringify(response) ?? '').includes(SUPPLIER_COST), `${method} ${route} exposes a supplier cost`);
  return response;
};

export const agreedTransfer = (supplier_id, origin_id, zone_id, starts_on) => ({
  supplier_id, origin_id, zone_id, mode: 'private', vehicle: 'Synthetic agreed vehicle', max_passengers: 50, charge_unit: 'service', currency: 'USD',
  amount: SUPPLIER_COST, child_amount: null, infant_amount: null, starts_on, ends_on: null, applies_both_directions: true, active: true,
});

export const agreedExcursion = (supplier_id, excursion_id, starts_on) => ({
  supplier_id, excursion_id, shift_id: null, charge_unit: 'person', currency: 'USD', amount: SUPPLIER_COST, child_amount: SUPPLIER_COST,
  infant_amount: SUPPLIER_COST, max_passengers: null, unit_name: null, unit_capacity: null, starts_on, ends_on: null, active: true,
});
