import { HttpException, HttpStatus } from '@nestjs/common';

// Захист від перебору пароля: після MAX_FAILURES невдалих спроб за email вхід тимчасово блокується на WINDOW_MS. 
const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

export class LoginThrottle {
  private state = new Map<string, { count: number; resetAt: number }>();

  assertAllowed(key: string, now = Date.now()): void {
    const s = this.state.get(key);
    if (s && s.resetAt > now && s.count >= MAX_FAILURES) {
      throw new HttpException({ code: 'TOO_MANY_ATTEMPTS' }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  recordFailure(key: string, now = Date.now()): void {
    const s = this.state.get(key);
    if (!s || s.resetAt <= now) {
      this.state.set(key, { count: 1, resetAt: now + WINDOW_MS });
    } else {
      s.count += 1;
    }
  }

  reset(key: string): void {
    this.state.delete(key);
  }
}
