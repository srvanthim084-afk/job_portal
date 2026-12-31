-- Mails whose candidate and application were created, and were held for review only because no phone or email could be read,
-- are imports (owner, 2026-12-31). The note stays on the message, without claiming there is a resume when the mail had none.
update email_messages
   set status = 'processed',
       reason = 'No phone or email in this mail'
         || case when coalesce(has_attachment, false) then ' or its resume - open the resume on the profile to add them.'
                 else ' and it carried no resume - download the resume from the job board and upload it to add them.' end
 where status = 'needs_review'
   and application_id is not null
   and reason like 'No email address or mobile number could be read from this email or the attached CV%'
   and reason like '%profile - open it to add the details. Application %';
