import { PrismaPg } from '@prisma/adapter-pg';
import { measurePos, recordPosTiming } from '../pos/timings';

export class TimedPrismaPg extends PrismaPg {
  override async connect() {
    const adapter = await super.connect();
    const pool = adapter.underlyingDriver();
    const checkout = pool.connect.bind(pool);
    type Callback = Parameters<typeof pool.connect>[0];
    type Client = NonNullable<Parameters<Callback>[1]>;

    // The adapter checks out a transaction client with the promise overload.
    // pg.Pool.query uses the callback overload for a stand-alone query.
    function connect(): Promise<Client>;
    function connect(callback: Callback): void;
    function connect(callback?: Callback) {
      if (!callback) return measurePos('db.pool.checkout.transaction', () => checkout());
      const requestedAt = performance.now();
      return checkout((error, client, release) => {
        recordPosTiming('db.pool.checkout.query', performance.now() - requestedAt);
        callback(error, client, release);
      });
    }
    pool.connect = connect;
    return adapter;
  }
}
