import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: 'medinexora',
    timestamp: new Date().toISOString(),
  });
}
