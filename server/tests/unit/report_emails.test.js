'use strict';

const report_emails = require('../../services/email/report_emails');

describe('report_emails', () => {
  describe('diff_started', () => {
    test('includes versions when >= 0', () => {
      const { subject, html_body } = report_emails.diff_started({
        base_id: 'b', base_version: 1, target_id: 't', target_version: 2,
        active_count: 3, waiting_count: 4
      });
      expect(subject).toBe('Ingenium Diffing Report Started');
      expect(html_body).toContain('Base Version: 1');
      expect(html_body).toContain('Target Version: 2');
      expect(html_body).toContain('Number of active jobs: 3');
      expect(html_body).toContain('Number of waiting jobs: 4');
    });

    test('omits versions when negative/undefined', () => {
      const { html_body } = report_emails.diff_started({
        base_id: 'b', base_version: -1, target_id: 't', target_version: undefined,
        active_count: 0, waiting_count: 0
      });
      expect(html_body).not.toContain('Base Version:');
      expect(html_body).not.toContain('Target Version:');
    });
  });

  describe('diff_error', () => {
    test('includes versions and message when >= 0', () => {
      const { subject, html_body } = report_emails.diff_error({
        base_id: 'b', base_version: 0, target_id: 't', target_version: 5, message: 'oops'
      });
      expect(subject).toBe('Ingenium Diffing Report Error');
      expect(html_body).toContain('Base Version: 0');
      expect(html_body).toContain('Target Version: 5');
      expect(html_body).toContain('oops');
    });

    test('omits versions when negative', () => {
      const { html_body } = report_emails.diff_error({
        base_id: 'b', base_version: -1, target_id: 't', target_version: -1, message: 'oops'
      });
      expect(html_body).not.toContain('Base Version:');
      expect(html_body).not.toContain('Target Version:');
    });
  });

  describe('pdf_started', () => {
    test('procedure subject', () => {
      const { subject, html_body } = report_emails.pdf_started({
        report_type: 'PROCEDURE', report_label: 'Procedure X', active_count: 1, waiting_count: 2
      });
      expect(subject).toBe('Ingenium Procedure PDF Report Started');
      expect(html_body).toContain('Procedure X');
    });

    test('execution subject', () => {
      const { subject } = report_emails.pdf_started({
        report_type: 'EXECUTION', report_label: 'As Run Y', active_count: 0, waiting_count: 0
      });
      expect(subject).toBe('Ingenium As Run PDF Report Started');
    });
  });

  describe('pdf_error', () => {
    test('procedure subject', () => {
      const { subject, html_body } = report_emails.pdf_error({
        report_type: 'PROCEDURE', report_label: 'Procedure X', message: 'bad'
      });
      expect(subject).toBe('Ingenium Procedure PDF Report Error');
      expect(html_body).toContain('bad');
    });

    test('execution subject', () => {
      const { subject } = report_emails.pdf_error({
        report_type: 'EXECUTION', report_label: 'As Run Y', message: 'bad'
      });
      expect(subject).toBe('Ingenium As Run PDF Report Error');
    });
  });
});
