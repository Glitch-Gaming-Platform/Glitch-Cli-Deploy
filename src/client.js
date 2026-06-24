import fs from 'node:fs';

import { ApiError, CliError } from './errors.js';
import { normalizeApiUrl } from './format.js';

export class DeploymentClient {
  constructor({ apiUrl, token, fetchImpl = globalThis.fetch, timeoutMs = 120000 }) {
    if (!fetchImpl) {
      throw new CliError('This CLI requires Node 18+ with global fetch support.');
    }

    this.apiUrl = normalizeApiUrl(apiUrl);
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async listDeployments(titleId, query = {}) {
    const params = new URLSearchParams(query);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return this.request('GET', `/titles/${titleId}/deployments${suffix}`);
  }

  async initiateMultipart(titleId) {
    return this.request('POST', `/titles/${titleId}/deployments/multipart/initiate`, { json: {} });
  }

  async getMultipartUrls(titleId, payload) {
    return this.request('POST', `/titles/${titleId}/deployments/multipart/urls`, { json: payload });
  }

  async completeMultipart(titleId, payload) {
    return this.request('POST', `/titles/${titleId}/deployments/multipart/complete`, { json: payload });
  }

  async confirmDeployment(titleId, payload) {
    return this.request('POST', `/titles/${titleId}/deployments/confirm`, { json: payload });
  }

  async request(method, apiPath, options = {}) {
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.token}`,
      'User-Agent': 'Glitch-Cli-Deploy/0.1',
      ...(options.headers || {}),
    };

    let body = options.body;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.json);
    }

    const response = await this.fetch(`${this.apiUrl}${apiPath}`, {
      method,
      headers,
      body,
      signal: timeoutSignal(this.timeoutMs),
    });

    return parseApiResponse(response);
  }

  async putFile(url, filePath, headers = {}) {
    const stat = await fs.promises.stat(filePath);
    const response = await this.fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/zip',
        'Content-Length': String(stat.size),
        ...headers,
      },
      body: fs.createReadStream(filePath),
      duplex: 'half',
      signal: timeoutSignal(this.timeoutMs),
    });

    if (!response.ok) {
      throw new ApiError(`Upload failed with HTTP ${response.status}.`, {
        status: response.status,
        data: await safeText(response),
      });
    }

    return response;
  }

  async putBuffer(url, buffer, headers = {}) {
    const response = await this.fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Length': String(buffer.length),
        ...headers,
      },
      body: buffer,
      signal: timeoutSignal(this.timeoutMs),
    });

    if (!response.ok) {
      throw new ApiError(`Part upload failed with HTTP ${response.status}.`, {
        status: response.status,
        data: await safeText(response),
      });
    }

    return response;
  }
}

async function parseApiResponse(response) {
  const text = await response.text();
  const data = text ? parseJsonOrText(text) : null;

  if (!response.ok) {
    const message = data?.message || data?.error || `API request failed with HTTP ${response.status}.`;
    throw new ApiError(message, { status: response.status, data });
  }

  return data;
}

function parseJsonOrText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function safeText(response) {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

function timeoutSignal(timeoutMs) {
  if (!timeoutMs || !AbortSignal.timeout) {
    return undefined;
  }

  return AbortSignal.timeout(timeoutMs);
}
