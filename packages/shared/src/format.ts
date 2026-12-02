const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const istDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'short',
  hour12: true,
});

const istDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
});

const istIsoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatINR(amount: number): string {
  return inrFormatter.format(amount);
}

export function formatISTDateTime(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  return istDateTimeFormatter.format(d);
}

export function formatISTDate(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  return istDateFormatter.format(d);
}

export function getISTDateString(date: Date = new Date()): string {
  return istIsoDateFormatter.format(date);
}

export function maskPhone(phone: string): string {
  if (phone.length <= 6) {
    return '****';
  }
  const prefix = phone.slice(0, 3);
  const suffix = phone.slice(-4);
  return `${prefix}****${suffix}`;
}

