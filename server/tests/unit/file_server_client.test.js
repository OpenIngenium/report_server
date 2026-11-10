'use strict';

process.env.FILE_SERVER_ACCESS_KEY = 'access-key';
process.env.FILE_SERVER_SECRET_KEY = 'secret-key';
process.env.MEDIA_BUCKET = 'media-bucket';
process.env.ING_SERVER = 'http://ing';
process.env.FILE_SERVER_API_HOST = 'http://files';

jest.mock('../../logger', () => require('./mocks/mockLogger').create());
jest.mock('axios', () => ({ put: jest.fn(), get: jest.fn(), delete: jest.fn() }));
jest.mock('uuid', () => ({ v4: jest.fn(() => 'uuid-xyz') }));

const axios = require('axios');
const client = require('../../services/fileserver/file_server_client');

beforeEach(() => {
  jest.clearAllMocks();
  axios.put.mockResolvedValue({ status: 200, headers: {}, data: '' });
  axios.delete.mockResolvedValue({ status: 204 });
});

describe('upload_file', () => {
  test('keys the object under reports/<date>/<uuid>/<filename> and returns the ingenium url', async () => {
    const url = await client.upload_file('media-bucket', 'r.pdf', Buffer.from('x'), 'PDF');

    const today = (new Date()).toISOString().split('T')[0];
    expect(axios.put).toHaveBeenCalledWith(
      `http://files/media-bucket/reports/${today}/uuid-xyz/r.pdf`,
      expect.any(Buffer),
      expect.objectContaining({ maxBodyLength: Infinity, maxContentLength: Infinity })
    );
    expect(url).toBe(`http://ing/file_server/media-bucket/reports/${today}/uuid-xyz/r.pdf`);
  });

  test('signs the request and sets the minio headers', async () => {
    await client.upload_file('media-bucket', 'r.pdf', Buffer.from('abc'), 'PDF');

    const headers = axios.put.mock.calls[0][2].headers;
    expect(headers['Content-Type']).toBe('application/pdf');
    expect(headers['Content-Length']).toBe(3);
    expect(headers['Expect']).toBe('100-continue');
    expect(headers['Authorization']).toMatch(/^AWS access-key:/);
    expect(headers['Date']).toEqual(expect.any(String));
  });

  test('throws a friendly message using the supplied upload type when the put fails', async () => {
    axios.put.mockRejectedValue({ message: 'net', code: 'ECONNREFUSED' });
    await expect(client.upload_file('media-bucket', 'r.pdf', Buffer.from('x'), 'Diff report'))
      .rejects.toThrow(/Diff report upload failed/);
  });

  test('defaults the upload type to PDF when called directly without one', async () => {
    axios.put.mockRejectedValue({ message: 'net', code: 'ECONNREFUSED' });
    await expect(client.upload_to_file_server('media-bucket', 'reports/2024-01-01/aaa/r.pdf', Buffer.from('x')))
      .rejects.toThrow(/PDF upload failed/);
  });
});

describe('list_objects', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <ListBucketResult>
      <IsTruncated>true</IsTruncated>
      <NextContinuationToken>tok&amp;2</NextContinuationToken>
      <Contents>
        <Key>reports/2024-01-01/aaa/one.pdf</Key>
        <LastModified>2024-01-01T00:00:00.000Z</LastModified>
        <Size>10</Size>
      </Contents>
      <Contents>
        <Key>reports/2024-01-02/bbb/two.pdf</Key>
        <LastModified>2024-01-02T00:00:00.000Z</LastModified>
        <Size>20</Size>
      </Contents>
    </ListBucketResult>`;

  test('requests ListObjectsV2 with the prefix and parses the response', async () => {
    axios.get.mockResolvedValue({ data: xml });

    const page = await client.list_objects('media-bucket', 'reports/');

    const [url, options] = axios.get.mock.calls[0];
    expect(url).toContain('http://files/media-bucket/?');
    expect(url).toContain('list-type=2');
    expect(url).toContain('prefix=reports%2F');
    expect(options.headers['Authorization']).toMatch(/^AWS access-key:/);

    expect(page.is_truncated).toBe(true);
    expect(page.next_token).toBe('tok&2');
    expect(page.objects).toEqual([
      { key: 'reports/2024-01-01/aaa/one.pdf', last_modified: '2024-01-01T00:00:00.000Z', size: 10 },
      { key: 'reports/2024-01-02/bbb/two.pdf', last_modified: '2024-01-02T00:00:00.000Z', size: 20 }
    ]);
  });

  test('signs the same path that is actually requested (regression: trailing-slash mismatch caused MinIO 403 SignatureDoesNotMatch)', async () => {
    axios.get.mockResolvedValue({ data: '<ListBucketResult></ListBucketResult>' });
    await client.list_objects('media-bucket', 'reports/');

    const [url, options] = axios.get.mock.calls[0];
    const requested_path = new URL(url).pathname;
    const signed_resource = options.headers['Authorization'];
    const string_to_sign = `GET\n\n\n${options.headers['Date']}\n${requested_path}`;
    const expected_signature = `AWS access-key:${client.createSignature('secret-key', string_to_sign)}`;
    expect(signed_resource).toBe(expected_signature);
  });

  test('passes the continuation token through', async () => {
    axios.get.mockResolvedValue({ data: '<ListBucketResult></ListBucketResult>' });
    await client.list_objects('media-bucket', 'reports/', 'tok&2');
    expect(axios.get.mock.calls[0][0]).toContain('continuation-token=tok%262');
  });

  test('returns an empty page for a response with no contents', async () => {
    axios.get.mockResolvedValue({ data: '<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>' });
    const page = await client.list_objects('media-bucket', 'reports/');
    expect(page.objects).toEqual([]);
    expect(page.is_truncated).toBe(false);
    expect(page.next_token).toBeNull();
  });
});

describe('parse_list_objects_xml', () => {
  test('returns an empty page when the xml body is not a string', () => {
    const page = client.parse_list_objects_xml(undefined);
    expect(page.objects).toEqual([]);
    expect(page.is_truncated).toBe(false);
    expect(page.next_token).toBeNull();
  });

  test('skips Contents entries without a Key and treats a missing Size as null', () => {
    const xml = `<ListBucketResult>
      <Contents><LastModified>2024-01-01T00:00:00.000Z</LastModified></Contents>
      <Contents><Key>reports/2024-01-01/aaa/one.pdf</Key></Contents>
    </ListBucketResult>`;
    const page = client.parse_list_objects_xml(xml);
    expect(page.objects).toEqual([
      { key: 'reports/2024-01-01/aaa/one.pdf', last_modified: null, size: null }
    ]);
  });
});

describe('list_objects without a prefix', () => {
  test('omits the prefix query parameter when none is supplied', async () => {
    axios.get.mockResolvedValue({ data: '<ListBucketResult></ListBucketResult>' });
    await client.list_objects('media-bucket', undefined);
    expect(axios.get.mock.calls[0][0]).not.toContain('prefix=');
  });
});

describe('delete_object', () => {
  test('issues a signed DELETE with an encoded key', async () => {
    await client.delete_object('media-bucket', 'reports/2024-01-01/aaa/my report.pdf');

    const [url, options] = axios.delete.mock.calls[0];
    expect(url).toBe('http://files/media-bucket/reports/2024-01-01/aaa/my%20report.pdf');
    expect(options.headers['Authorization']).toMatch(/^AWS access-key:/);
  });

  test('propagates delete failures', async () => {
    axios.delete.mockRejectedValue(new Error('denied'));
    await expect(client.delete_object('media-bucket', 'reports/a/b/c.pdf')).rejects.toThrow('denied');
  });
});
