# Usage guide

## 1. Define a target

Use **cURL targets** when you need to preserve a method, headers, query parameters, or request body. A safe staging example looks like this:

```bash
curl 'https://staging.example.com/api/health' \
  -H 'Accept: application/json'
```

Use **Single URL** for a focused endpoint check. Select the load type that matches the question you are answering:

- **Fixed** sends a known total number of requests.
- **Concurrency** keeps a chosen number of requests in flight until the total is reached.
- **Duration** keeps the selected concurrency running for a time window.
- **Arrival rate** schedules request starts at a fixed requests-per-second rate for a time window. It is open-loop: a slow response does not make the scheduler wait before launching the next request.

## 2. Shape the traffic

For cURL targets, choose a fire mode:

- **Spike** starts the planned wave together.
- **Bulk** sends batches of the configured size.
- **Sequential** sends one request at a time for a low-pressure baseline.

Start with a small request count against staging. Increase it gradually instead of starting with an unbounded or production-sized run.

## 3. Review guardrails

Set an explicit timeout limit. The warm-up estimator can suggest a value based on observed response timing, but the final timeout remains visible and editable.

Requests using methods other than `GET` and `HEAD` require confirmation before a live request is sent. This is a safety prompt, not an authorization system; always verify the target and test window yourself.

## 4. Run and inspect

Select **Run load test** from the command bar. During a run, the header state and progress bar show the current phase. Use **Stop** to cancel the active run.

After completion:

- **Run history** keeps local snapshots for comparison.
- **Run details** shows totals, success rate, throughput, average latency, and p50/p90/p95/p99 values.
- **Generator health** shows the main-process event-loop delay. Arrival-rate runs also show schedule lag, so you can distinguish API latency from local generator pressure.
- The request table shows status, duration, method, and response preview for individual rows.

## 5. Repeat or schedule

Enable **Repeat until stopped** for a controlled repeated run. For recurring checks, use **Scheduler**, set the interval and run count, and keep the target in a safe environment.

## Responsible testing checklist

- Confirm written authorization for the target.
- Prefer staging or a dedicated test environment.
- Set a bounded request count or duration.
- Monitor server health, rate limits, and costs.
- Stop immediately if the service shows signs of distress.

