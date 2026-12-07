export async function request(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<Response> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${method} ${url.split("?")[0]}`);
  return res;
}

export async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  return (await (await request("GET", url, headers)).json()) as T;
}
