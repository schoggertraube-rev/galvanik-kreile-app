import {GET} from '@/app/api/heute/modell/handler';
import {readTodayDeviceResponse} from '@/lib/offline/refreshDeviceToday';

export async function todayDevicePort() {
 return readTodayDeviceResponse(await GET(new Request('http://127.0.0.1/api/heute/modell?nur=veraltet')));
}
