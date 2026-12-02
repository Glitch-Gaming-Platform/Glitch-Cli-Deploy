import fs from 'node:fs';

import Glitch from 'glitch-javascript-sdk';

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
    Glitch.config.Config.setConfig(this.apiUrl, this.token);
  }

  async listDeployments(titleId, query = {}) {
    return sdkCall(() => Glitch.api.Titles.listBuilds(titleId, query));
  }

  async initiateMultipart(titleId) {
    return sdkCall(() => Glitch.api.Titles.initiateMultipartUpload(titleId, {}));
  }

  async getMultipartUrls(titleId, payload) {
    return sdkCall(() => Glitch.api.Titles.getMultipartUrls(titleId, payload));
  }

  async completeMultipart(titleId, payload) {
    return sdkCall(() => Glitch.api.Titles.completeMultipartUpload(titleId, payload));
  }

  async confirmDeployment(titleId, payload) {
    return sdkCall(() => Glitch.api.Titles.confirmDeployment(titleId, payload));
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

export class HostingClient {
  constructor({ apiUrl, token, fetchImpl = globalThis.fetch, timeoutMs = 120000 }) {
    if (!fetchImpl) {
      throw new CliError('This CLI requires Node 18+ with global fetch support.');
    }

    this.apiUrl = normalizeApiUrl(apiUrl);
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    Glitch.config.Config.setConfig(this.apiUrl, this.token);
  }

  async dashboard(titleId) {
    return sdkCall(() => Glitch.api.Hosting.dashboard(titleId));
  }

  async releases(titleId, siteId, query = {}) {
    return sdkCall(() => Glitch.api.Hosting.releases(titleId, siteId, query));
  }

  async createUploadUrl(titleId, siteId) {
    return sdkCall(() => Glitch.api.Hosting.createUploadUrl(titleId, siteId));
  }

  async createRelease(titleId, siteId, payload) {
    return sdkCall(() => Glitch.api.Hosting.createRelease(titleId, siteId, payload));
  }

  async promoteRelease(titleId, siteId, releaseId) {
    return sdkCall(() => Glitch.api.Hosting.promoteRelease(titleId, siteId, releaseId));
  }

  async putFile(url, filePath, headers = {}) {
    const stat = await fs.promises.stat(filePath);
    const response = await this.fetch(url, {
      method: 'PUT',
      headers: {
        'x-ms-blob-type': 'BlockBlob',
        'Content-Type': 'application/zip',
        'Content-Length': String(stat.size),
        ...headers,
      },
      body: fs.createReadStream(filePath),
      duplex: 'half',
      signal: timeoutSignal(this.timeoutMs),
    });

    if (!response.ok) {
      const errorBody = await safeText(response);
      // Azure can reject a server-issued SAS when the configured storage key
      // was rotated or the signature was constructed incorrectly. A second
      // upload with unchanged credentials is not a repair and risks duplicate
      // Hosting releases, so report an operator-actionable, secret-free error.
      if (response.status === 403 && /AuthenticationFailed|Signature did not match/i.test(errorBody)) {
        throw new ApiError(
          'Glitch Hosting signed-upload authentication failed (Azure HTTP 403). '+
          'Ask the Glitch operator to verify the hosting storage account/key and SAS signer; '+
          'do not retry the unchanged upload until the platform issue is resolved.',
          { status: response.status, code: 'HOSTING_SAS_AUTHENTICATION_FAILED' },
        );
      }
      throw new ApiError(`Secure build upload failed with HTTP ${response.status}.`, {
        status: response.status,
        data: errorBody,
      });
    }

    return response;
  }
}

async function sdkCall(operation) {
  try {
    const response = await operation();
    return response?.data ?? response;
  } catch (error) {
    const data = error?.response?.data;
    throw new ApiError(data?.message || data?.error || error?.message || 'Glitch API request failed.', {
      status: error?.response?.status,
      data,
    });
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
