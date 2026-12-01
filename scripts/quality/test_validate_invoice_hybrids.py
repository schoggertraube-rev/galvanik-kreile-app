from email.message import Message
from pathlib import Path
import runpy
import unittest
from unittest.mock import call, patch, sentinel
from urllib.error import HTTPError


open_validator = runpy.run_path(str(Path(__file__).with_name('validate-invoice-hybrids.py')))['open_validator']
URL = 'https://example.invalid/TEST-validator'


def failure(status, retry_after=None):
    headers = Message()
    if retry_after is not None:
        headers['Retry-After'] = retry_after
    return HTTPError(URL, status, 'TEST download failure', headers, None)


class ValidatorDownloadTests(unittest.TestCase):
    @patch('time.sleep')
    @patch('urllib.request.urlopen', side_effect=[failure(429, '120'), failure(429), sentinel.response])
    def test_recovers_after_two_rate_limits(self, open_url, sleep):
        self.assertIs(open_validator(URL), sentinel.response)
        self.assertEqual(open_url.call_args_list, [call(URL, timeout=60)] * 3)
        self.assertEqual(sleep.call_args_list, [call(60), call(15)])

    @patch('time.time', return_value=0)
    @patch('time.sleep')
    @patch('urllib.request.urlopen', side_effect=[
        failure(503, 'Thu, 01 Jan 1970 00:00:12 GMT'), sentinel.response,
    ])
    def test_honors_retry_date(self, open_url, sleep, clock):
        self.assertIs(open_validator(URL), sentinel.response)
        sleep.assert_called_once_with(12)

    @patch('time.sleep')
    @patch('urllib.request.urlopen', side_effect=[failure(503) for _ in range(5)])
    def test_propagates_the_fifth_server_error(self, open_url, sleep):
        with self.assertRaises(HTTPError):
            open_validator(URL)
        self.assertEqual(open_url.call_count, 5)
        self.assertEqual(sleep.call_args_list, [call(5), call(15), call(30), call(60)])

    @patch('time.sleep')
    @patch('urllib.request.urlopen', side_effect=failure(404))
    def test_does_not_retry_other_client_errors(self, open_url, sleep):
        with self.assertRaises(HTTPError):
            open_validator(URL)
        open_url.assert_called_once()
        sleep.assert_not_called()
