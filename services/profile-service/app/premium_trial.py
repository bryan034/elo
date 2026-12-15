"""Manage complimentary Premium from the Profile container."""
import argparse
import os
import sys
from datetime import date
from getpass import getpass
from uuid import UUID

from pymongo import MongoClient
from pymongo.errors import PyMongoError

from app.core.mail import normalize_email
from app.repositories.billing import PremiumInviteRepository, TrialRepository


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('lookup', help='Show verified IDs and providers for a privately entered email.')
    for action in ('grant', 'revoke'):
        command = commands.add_parser(action)
        command.add_argument('account_id', type=UUID)
        command.add_argument('--through', required=True, type=date.fromisoformat, help='Last day in Singapore (YYYY-MM-DD)')
    invite = commands.add_parser('invite', help='Open-ended Premium for emails read from stdin, one per line.')
    invite.add_argument('--uat', action='store_true', help='Show the UAT tester welcome instead of the general one.')
    commands.add_parser('uninvite', help='End invited Premium for emails read from stdin.')
    commands.add_parser('invited', help='List invited emails and whether they have signed in.')
    args = parser.parse_args()
    try:
        with MongoClient(os.environ['MONGODB_URI'], serverSelectionTimeoutMS=5000) as client:
            trials = TrialRepository(client[os.environ['MONGODB_DATABASE']].accounts)
            invites = PremiumInviteRepository(trials.accounts)
            if args.action == 'invited':
                for email, welcome, claimed in invites.listing():
                    print(email, welcome, 'has Premium' if claimed else 'not signed in yet')
                return
            if args.action in ('invite', 'uninvite'):
                emails = sorted({normalize_email(line.strip()) for line in sys.stdin if line.strip()})
                if not emails:
                    parser.error('Supply at least one email on stdin.')
                if args.action == 'invite':
                    invites.add(emails, 'uat' if args.uat else 'thanks')
                    print(f'Invited {len(emails)} email(s). Premium applies when each is verified and signed in.')
                else:
                    print(f'Removed {len(emails)} invite(s) and ended Premium on {invites.remove(emails)} account(s).')
                return
            if args.action == 'lookup':
                matches = list(trials.lookup(normalize_email(getpass('Verified email (hidden): ').strip())))
                if not matches:
                    parser.error('No verified account found.')
                for account in matches:
                    print(account['id'], account['provider'], 'trial through', account.get('premium_trial_through', 'none'))
                return
            account_id = str(args.account_id)
            if args.action == 'grant':
                if not trials.grant(account_id, args.through):
                    parser.error('Requires a verified Free account with no Stripe link or active trial.')
                print(f'{account_id} has Premium through {args.through} (Singapore).')
            else:
                if not trials.revoke(account_id, args.through):
                    parser.error('No matching trial. Check the ID and last day.')
                print(f'Removed the trial for {account_id}.')
    except ValueError as exc:
        parser.error(str(exc))
    except PyMongoError:
        parser.error('Profile storage unavailable. Check trial status before retrying.')


if __name__ == '__main__':
    main()
