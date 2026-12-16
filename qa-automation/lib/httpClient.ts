export interface HttpResponse<T = any> {
  status: number;
  data: T;
  rawText: string;
}

function parseSetCookies(res: Response): string[] {
  const headersObj = res.headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headersObj.getSetCookie === 'function') {
    return headersObj.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

export class SessionClient {
  private readonly cookies = new Map<string, string>();
  private csrfToken = '';
  public user: {
    id: string;
    username: string;
    displayName: string;
    systemRole: string;
  } | null = null;

  constructor(private readonly baseUrl: string) {}

  private absorbCookies(res: Response): void {
    for (const raw of parseSetCookies(res)) {
      const pair = raw.split(';', 1)[0];
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  }

  private cookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  private async ensureCsrf(): Promise<void> {
    if (this.csrfToken) return;
    const res = await this.request<{ csrfToken: string }>('GET', '/api/auth/csrf');
    if (res.status !== 200 || !res.data?.csrfToken) {
      throw new Error(`Failed to fetch CSRF token: HTTP ${res.status}`);
    }
    this.csrfToken = res.data.csrfToken;
  }

  /**
   * Authenticates once and caches session cookie + CSRF token.
   * Never retries on failure to avoid triggering account lockout.
   */
  async loginOnce(username: string, password: string): Promise<void> {
    await this.ensureCsrf();
    const res = await this.request<{
      user?: {
        id: string;
        username: string;
        displayName: string;
        systemRole: string;
      };
      error?: string;
      message?: string;
    }>('POST', '/api/auth/login', { username, password });

    if (res.status !== 200 || !res.data?.user) {
      throw new Error(
        `Login failed for ${username}: HTTP ${res.status} (${res.data?.error ?? res.rawText})`
      );
    }
    this.user = res.data.user;
    // Refresh CSRF token bound to authenticated session if cookie rotated.
    this.csrfToken = '';
    await this.ensureCsrf();
  }

  async request<T = any>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    apiPath: string,
    body?: unknown
  ): Promise<HttpResponse<T>> {
    const isMutating = method !== 'GET';
    if (isMutating && apiPath !== '/api/auth/csrf') {
      await this.ensureCsrf();
    }

    const headers: Record<string, string> = {};
    const cookieStr = this.cookieHeader();
    if (cookieStr) {
      headers['cookie'] = cookieStr;
    }
    if (isMutating && this.csrfToken) {
      headers['x-csrf-token'] = this.csrfToken;
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }

    const res = await fetch(`${this.baseUrl}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    this.absorbCookies(res);
    const rawText = await res.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = rawText;
    }
    return {
      status: res.status,
      data: parsed as T,
      rawText,
    };
  }

  async uploadMultipart<T = any>(
    apiPath: string,
    fileBytes: Uint8Array,
    filename: string,
    mimeType: string
  ): Promise<HttpResponse<T>> {
    await this.ensureCsrf();

    const headers: Record<string, string> = {};
    const cookieStr = this.cookieHeader();
    if (cookieStr) {
      headers['cookie'] = cookieStr;
    }
    if (this.csrfToken) {
      headers['x-csrf-token'] = this.csrfToken;
    }

    const form = new FormData();
    const copiedBytes = new Uint8Array(fileBytes);
    form.append('file', new Blob([copiedBytes], { type: mimeType }), filename);

    const res = await fetch(`${this.baseUrl}${apiPath}`, {
      method: 'POST',
      headers,
      body: form,
    });
    this.absorbCookies(res);
    const rawText = await res.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = rawText;
    }
    return {
      status: res.status,
      data: parsed as T,
      rawText,
    };
  }
}

export function getKathmanduTodayStr(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}
