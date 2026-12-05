import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { Repository } from 'typeorm';
import { User } from '../entities';
import { LoginThrottle } from './login-throttle';

const BCRYPT_MAX_BYTES = 72;
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

@Injectable()
export class AuthService {
  private throttle = new LoginThrottle();

  constructor(
    @InjectRepository(User) private users: Repository<User>,
    private jwt: JwtService,
  ) {}

  async register(email: string, password: string) {
    if (Buffer.byteLength(password, 'utf8') > BCRYPT_MAX_BYTES) {
      throw new BadRequestException({ code: 'PASSWORD_TOO_LONG', maxBytes: BCRYPT_MAX_BYTES });
    }
    if (await this.users.findOne({ where: { email } })) {
      throw new BadRequestException('Такий email вже зареєстровано');
    }
    const user = this.users.create({
      email,
      passwordHash: await bcrypt.hash(password, 10),
      role: 'customer',
    });
    await this.users.save(user);
    return this.issue(user);
  }
  
  async login(email: string, password: string) {
    const key = email.toLowerCase();
    this.throttle.assertAllowed(key);
    const user = await this.users.findOne({ where: { email } });
    const match = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    const ok = !!user && match;
    if (!ok) {
      this.throttle.recordFailure(key);
      throw new UnauthorizedException('Невірний email або пароль');
    }
    this.throttle.reset(key);
    return this.issue(user);
  }

  private issue(user: User) {
    const accessToken = this.jwt.sign({ sub: user.id, role: user.role });
    return { accessToken, role: user.role };
  }
}
