'use strict';

const Service = require('../../services/Service');
const HealthService = require('../../services/HealthService');

describe('HealthService.health_get', () => {
  test('resolves an OK health status', async () => {
    const res = await HealthService.health_get();
    expect(res.code).toBe(200);
    expect(res.payload).toEqual({ status: 'OK' });
  });

  test('resolves a 500 rejection if building the response throws', async () => {
    jest.spyOn(Service, 'successResponse').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const res = await HealthService.health_get();
    expect(res.code).toBe(500);
    expect(res.payload.message).toBe('Unexpected error for health check');
  });
});
